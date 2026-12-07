import { expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The common-questions map: for each question in qa/common-questions/questions.json, the exact prompt and official
 * pages the site builds (FAQ_MODE=map: with the checked-answer map on and the eval/faq-holdout.json questions held out
 * of it). FAQ_CAPTURE_ONLY=1 stops there (free: the answers are written by agents, scripts/faq/README.md); otherwise,
 * with real keys, Claude Haiku and DeepSeek Flash/Pro answer each prompt. Runs only with RUN_FAQ_EVAL=1. Output:
 * FAQ_OUT, gzipped JSON.
 */
const RUN = process.env.RUN_FAQ_EVAL === "1";

type Captured = { system: string; user: string };
/** Route calls run in parallel: each one records its prompt into its own slot. */
const slot = new AsyncLocalStorage<{ prompt?: Captured }>();

vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", async () => {
  const real = (await vi.importActual<{ default: new (o: unknown) => { messages: { create: (...a: unknown[]) => Promise<unknown> } } }>("@anthropic-ai/sdk")).default;
  return {
    default: class {
      private r: InstanceType<typeof real>;
      constructor(o: unknown) {
        this.r = new real(o);
      }
      get messages() {
        const r = this.r;
        return {
          create: (...a: unknown[]) => r.messages.create(...a),
          stream: (p: { system: string; messages: { content: string }[] }) => {
            const st = slot.getStore();
            if (st) st.prompt = { system: p.system, user: p.messages[0].content };
            return {
              async *[Symbol.asyncIterator]() {
                yield { type: "content_block_delta", delta: { type: "text_delta", text: "(captured)" } };
              },
              abort() {},
              finalMessage: async () => ({ usage: { input_tokens: 0, output_tokens: 0 }, stop_reason: "end_turn" }),
            };
          },
        };
      }
      models = { list: async () => ({}) };
    },
  };
});

async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

type Question = { id: string; q: string; lang: string; topic: string; office_hint: string | null; origin: string };

it.skipIf(!RUN)("common questions: retrieval + baseline answers", async () => {
  vi.stubEnv("MOCK_LLM", "0");
  vi.stubEnv("ANSWER_CACHE", "off");
  vi.stubEnv("AI_DAILY_PER_IP", "1000000");
  vi.stubEnv("AI_HOURLY_PER_IP", "0");
  vi.stubEnv("AI_DAILY_BUDGET_USD", "40");
  vi.stubEnv("RATE_LIMIT_PER_MIN", "1000000");
  vi.stubEnv("ANSWER_DEADLINE_MS", "90000");
  vi.stubEnv("AI_PRIMARY_PROVIDER", "off");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("PUBLIC_SITE", "");
  (await import("@/lib/kv")).setSharedKv(null);
  const real = (await vi.importActual<{ default: new (o: unknown) => { messages: { create: (p: unknown, o?: unknown) => Promise<{ content: { type: string; text?: string }[]; usage: { input_tokens: number; output_tokens: number } }> } } }>("@anthropic-ai/sdk")).default;
  const claude = new real({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1 });
  const { MODELS, LIMITS } = await import("@/lib/config");
  const { costUsd } = await import("@/lib/spend");
  const { POST } = await import("@/app/api/ask/route");
  const { primaryConfig, callPrimary } = await import("@/lib/primary");
  const { checkAnswer } = await import("@/lib/answer-check");
  const { makeScrubber } = await import("@/lib/scrub");
  const { resetHealth } = await import("@/lib/health");
  const { MISSIONS } = await import("@/lib/missions");
  const { WILAYAS } = await import("@/lib/posts");
  const env = { ...process.env, AI_PRIMARY_PROVIDER: "openrouter" };
  const pro = primaryConfig(env, "pro")!;
  const flash = primaryConfig(env, "flash")!;
  if (process.env.FAQ_CAPTURE_ONLY !== "1") expect(pro && flash).toBeTruthy();
  const started = Date.now();
  const [lo, hi] = (process.env.FAQ_RANGE ?? "0-100000").split("-").map(Number);
  // FAQ_MODE=map: the checked-answer map is on, and every asked question is held out of it (eval/faq-holdout.json).
  const mapMode = process.env.FAQ_MODE === "map";
  const captureOnly = process.env.FAQ_CAPTURE_ONLY === "1";
  const holdout: string[] = mapMode ? JSON.parse(readFileSync("eval/faq-holdout.json", "utf8")) : [];
  if (mapMode) vi.stubEnv("FAQ_EXAMPLES", "1");
  const all = JSON.parse(readFileSync(process.env.FAQ_FILE ?? "qa/common-questions/questions.json", "utf8")) as Question[];
  const questions = (mapMode ? all.filter((x) => holdout.includes(x.id)) : all).slice(lo, hi);
  const offices = MISSIONS.filter((m) => m.type !== "Permanent Mission");
  const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  /** The answer to "where do you live?" a visitor would give (only used when the site asks). */
  const whereFor = (x: Question) => {
    const hint = fold(`${x.office_hint ?? ""} ${x.q}`);
    const byCity = offices.find((m) => m.city && hint.includes(fold(m.city)));
    if (byCity) return { in: "abroad", country: byCity.country, city: byCity.city };
    const byCountry = offices.find((m) => hint.includes(fold(m.country)) || (m.country_fr && hint.includes(fold(m.country_fr))));
    if (byCountry) return { in: "abroad", country: byCountry.country, city: byCountry.city };
    const w = WILAYAS.find((y) => new RegExp(`\\b${fold(y.name)}\\b`).test(hint) || (y.ar && x.q.includes(y.ar)));
    if (w) return { in: "dz", wilaya: w.name };
    const abroad = /abroad|étranger|etranger|france|خارج|برّا|برا|barra|ghorba|غربة/i.test(hint);
    return abroad ? { in: "abroad", country: "France", city: "Paris" } : { in: "dz", wilaya: "Alger" };
  };

  const ask = async (x: Question, lang: string, where: unknown) => {
    const st: { prompt?: Captured } = {};
    const raw = await slot.run(st, async () => {
      const res = await POST(new Request("http://eval/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": `10.77.${Math.floor(Math.random() * 250)}.1`, ...(mapMode ? { "x-faq-exclude": holdout.join(",") } : {}) },
        body: JSON.stringify({ question: x.q, lang, context: "", buffer: true, ...(where ? { where } : {}) }),
      }));
      return res.text();
    });
    const nl = raw.indexOf("\n");
    let meta: { answerLang: string; sources: { n: number; url: string; title: string }[] } | null = null;
    try {
      meta = JSON.parse(raw.slice(0, nl));
    } catch {
      /* route error */
    }
    return { meta, prompt: st.prompt, text: raw.slice(nl + 1, nl + 1500) };
  };
  const askClaude = async (system: string, user: string) => {
    const t0 = Date.now();
    try {
      const r = await claude.messages.create({ model: MODELS.answer, max_tokens: LIMITS.answerMaxTokens, thinking: { type: "disabled" }, system, messages: [{ role: "user", content: user }] }, { timeout: 60_000 });
      return { text: r.content.map((b) => b.text ?? "").join(""), ms: Date.now() - t0, cost: costUsd(MODELS.answer, r.usage), error: null as string | null };
    } catch (e) {
      return { text: "", ms: Date.now() - t0, cost: 0, error: String(e instanceof Error ? e.message : e).slice(0, 200) };
    }
  };
  const askDeepSeek = async (cfg: NonNullable<typeof pro>, system: string, user: string) => {
    const t0 = Date.now();
    try {
      const r = await callPrimary(cfg, system, user, LIMITS.answerMaxTokens, { timeoutMs: 90_000 });
      return { text: r.text, ms: Date.now() - t0, cost: r.usage?.cost_usd ?? null, error: null as string | null };
    } catch (e) {
      return { text: "", ms: Date.now() - t0, cost: 0, error: String(e instanceof Error ? e.message : e).slice(0, 200) };
    }
  };

  const rows: unknown[] = [];
  const save = () => {
    const out = { runId: process.env.EVAL_RUN_ID ?? null, built: new Date().toISOString(), minutes: Math.round((Date.now() - started) / 6000) / 10, models: { claude: MODELS.answer, pro: pro?.model ?? null, flash: flash?.model ?? null }, mode: mapMode ? "map" : "plain", range: [lo, hi], total: questions.length, rows };
    writeFileSync(process.env.FAQ_OUT ?? "faq-eval.json.gz", gzipSync(JSON.stringify(out)));
  };
  let done = 0;
  await pool(questions, Number(process.env.FAQ_POOL ?? 20), async (x) => {
    const lang = x.lang === "darija" ? "dz" : x.lang;
    if (done % 25 === 0) resetHealth();
    let r = await ask(x, lang, null);
    let where: unknown = null;
    if (!r.prompt) {
      where = whereFor(x);
      r = await ask(x, lang, where);
    }
    if (!r.prompt || !r.meta) {
      rows.push({ ...x, where, kind: "route", routeText: r.text, sources: r.meta?.sources ?? [] });
    } else {
      const meta = r.meta;
      const sources = meta.sources.map((s) => ({ ...s, excerpts: [] as string[] }));
      for (const m of r.prompt.user.matchAll(/<source n="(\d+)"[^>]*>\n([\s\S]*?)\n<\/source>/g)) {
        const s = sources.find((y) => y.n === Number(m[1]));
        if (s) s.excerpts.push(m[2]);
      }
      const officeContext = (r.prompt.system.match(/WHERE THE PERSON IS:[^\n]*/)?.[0] ?? "") + "\nNew York San Francisco Washington";
      const grade = (text: string) => {
        const scrub = makeScrubber(meta.answerLang as "en");
        const clean = (scrub.push(text) + scrub.flush()).trim();
        const gate = checkAnswer({ text: clean, lang: meta.answerLang as "en", sources, question: x.q, extraContext: officeContext });
        return { text: clean, gate };
      };
      const { resetPrimary } = await import("@/lib/primary");
      resetPrimary();
      // FAQ_CAPTURE_ONLY=1: retrieval and prompts only (free; answers come from elsewhere).
      const none = { text: "", ms: 0, cost: 0, error: "skipped" };
      const [c, dp, df] = captureOnly
        ? [none, none, none]
        : await Promise.all([askClaude(r.prompt.system, r.prompt.user), askDeepSeek(pro, r.prompt.system, r.prompt.user), askDeepSeek(flash, r.prompt.system, r.prompt.user)]);
      rows.push({
        ...x, where, kind: "prompt", answerLang: meta.answerLang,
        sources: sources.map((s) => ({ n: s.n, url: s.url, title: s.title })),
        prompt: r.prompt,
        haiku: { ...c, ...grade(c.text) }, pro: { ...dp, ...grade(dp.text) }, flash: { ...df, ...grade(df.text) },
      });
    }
    if (++done % 50 === 0) {
      save();
      console.log(`[faq-eval] ${done}/${questions.length}`);
    }
  });
  save();
  console.log(`[faq-eval] done ${rows.length} in ${Math.round((Date.now() - started) / 60000)} min`);
}, 44 * 60_000);
