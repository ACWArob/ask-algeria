import { expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";

/**
 * Which AI steps may use DeepSeek (OpenRouter, paid) instead of Claude? Runs only with RUN_MODEL_EVAL=1 and real keys
 * (ANTHROPIC_API_KEY, OPENROUTER_API_KEY), e.g. on a Vercel build (scripts/build-eval.mjs). Costs about $0.30.
 *
 * - answer:    the 48 rubric questions in qa/answer-eval-rubric.json. Each gets the exact prompt and official pages
 *              the site would send; Claude (the production answer model), DeepSeek V4 Pro and V4 Flash answer it.
 * - expand:    the 189 search questions: Haiku vs Flash rewrite them, and the written-answer search must still put
 *              a relevant page in the top 3.
 * - translate: short official-page excerpts translated by Claude and Flash.
 * Every reply goes through the same automatic checks the site uses (lib/answer-check.ts). Output: EVAL_OUT (JSON).
 */
const RUN = process.env.RUN_MODEL_EVAL === "1";

type Captured = { system: string; user: string };
const captured: Captured[] = [];

vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", async () => {
  const real = (await vi.importActual<{ default: new (o: unknown) => { messages: { create: (...a: unknown[]) => Promise<unknown>; stream: (...a: unknown[]) => unknown } } }>("@anthropic-ai/sdk")).default;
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
          // Answers: record the prompt instead of generating (each model is asked separately below).
          stream: (p: { system: string; messages: { content: string }[] }) => {
            captured.push({ system: p.system, user: p.messages[0].content });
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

it.skipIf(!RUN)("DeepSeek vs Claude, step by step", async () => {
  vi.stubEnv("MOCK_LLM", "0");
  vi.stubEnv("ANSWER_CACHE", "off");
  vi.stubEnv("AI_DAILY_PER_IP", "100000");
  vi.stubEnv("AI_HOURLY_PER_IP", "0");
  vi.stubEnv("RATE_LIMIT_PER_MIN", "100000");
  vi.stubEnv("ANSWER_DEADLINE_MS", "60000");
  vi.stubEnv("AI_PRIMARY_PROVIDER", "off");
  // In-memory spending guard for the eval itself (a build has no request context for the shared store).
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("PUBLIC_SITE", "");
  // Never the shared store from a build: the eval's own guard runs in memory (the first build run was refused there).
  (await import("@/lib/kv")).setSharedKv(null);
  const real = (await vi.importActual<{ default: new (o: unknown) => { messages: { create: (p: unknown, o?: unknown) => Promise<{ content: { type: string; text?: string }[]; usage: { input_tokens: number; output_tokens: number } }> } } }>("@anthropic-ai/sdk")).default;
  const claude = new real({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1 });
  const { MODELS, LIMITS } = await import("@/lib/config");
  const { costUsd } = await import("@/lib/spend");
  const { POST } = await import("@/app/api/ask/route");
  const { primaryConfig, callPrimary, resetPrimary } = await import("@/lib/primary");
  const { checkAnswer, checkTranslation } = await import("@/lib/answer-check");
  const { makeScrubber } = await import("@/lib/scrub");
  const env = { ...process.env, AI_PRIMARY_PROVIDER: "openrouter" };
  const pro = primaryConfig(env, "pro")!;
  const flash = primaryConfig(env, "flash")!;
  expect(pro && flash).toBeTruthy();
  const started = Date.now();

  const askClaude = async (model: string, system: string, user: string, max: number) => {
    const t0 = Date.now();
    try {
      const r = await claude.messages.create({ model, max_tokens: max, thinking: { type: "disabled" }, system, messages: [{ role: "user", content: user }] }, { timeout: 45_000 });
      return { text: r.content.map((b) => b.text ?? "").join(""), ms: Date.now() - t0, usage: r.usage, cost: costUsd(model, r.usage), error: null as string | null };
    } catch (e) {
      return { text: "", ms: Date.now() - t0, usage: null, cost: 0, error: String(e instanceof Error ? e.message : e).slice(0, 200) };
    }
  };
  const askDeepSeek = async (cfg: NonNullable<typeof pro>, system: string, user: string, max: number) => {
    const t0 = Date.now();
    resetPrimary();
    try {
      const r = await callPrimary(cfg, system, user, max, { timeoutMs: 45_000 });
      return { text: r.text, ms: Date.now() - t0, usage: r.usage, cost: r.usage?.cost_usd ?? null, truncated: r.truncated, error: null as string | null };
    } catch (e) {
      return { text: "", ms: Date.now() - t0, usage: null, cost: 0, truncated: false, error: String(e instanceof Error ? e.message : e).slice(0, 200) };
    }
  };

  // ── 1. Written answers ──
  const rubric = JSON.parse(readFileSync("qa/answer-eval-rubric.json", "utf8")).items as {
    id: string; language: string; question: string; context?: string; grounding_urls: string[]; must_not: string[]; expected_topics: string[];
  }[];
  const { resetHealth } = await import("@/lib/health");
  const { MISSIONS, missionHosts } = await import("@/lib/missions");
  /** The answer to "where do you live?" a visitor would give, from what the rubric expects (only if the site asks). */
  const whereFor = (it: (typeof rubric)[number]) => {
    const hosts = it.grounding_urls.map((u) => new URL(u).hostname.replace(/^www\./, ""));
    // The first grounding page that belongs to a mission says which office the rubric has in mind.
    const host = hosts.find((h) => MISSIONS.some((x) => missionHosts(x).includes(h)));
    const m = host ? MISSIONS.find((x) => missionHosts(x).includes(host)) : undefined;
    if (m) return { in: "abroad", country: m.country, city: m.city };
    const abroad = /abroad|from abroad|à l'étranger|depuis la france|en france|خارج|برّا|برا|barra|men amrika/i.test(`${it.question} ${it.context ?? ""}`);
    return abroad ? { in: "abroad", country: "France", city: "Paris" } : { in: "dz", wilaya: "Alger" };
  };
  const ask = async (it: (typeof rubric)[number], lang: string, where: unknown) => {
    captured.length = 0;
    resetHealth();
    const res = await POST(new Request("http://eval/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "10.77.0.1" },
      body: JSON.stringify({ question: it.question, lang, context: it.context ?? "", buffer: true, ...(where ? { where } : {}) }),
    }));
    const raw = await res.text();
    const nl = raw.indexOf("\n");
    let meta: { answerLang: string; sources: { n: number; url: string; title: string }[] } | null = null;
    try {
      meta = JSON.parse(raw.slice(0, nl));
    } catch {
      /* route error */
    }
    return { meta, prompt: captured.at(-1), text: raw.slice(nl + 1, nl + 600) };
  };
  const answers = [];
  for (const it of rubric) {
    const lang = it.language === "darija" ? "dz" : it.language;
    let r = await ask(it, lang, null);
    let where: unknown = null;
    if (!r.prompt) {
      where = whereFor(it);
      r = await ask(it, lang, where);
    }
    answers.push({ it, lang, meta: r.meta, prompt: r.prompt, where, routeText: r.prompt ? null : r.text });
  }
  const answerRows = await pool(answers, 4, async ({ it, lang, meta, prompt, where, routeText }) => {
    if (!prompt || !meta) return { id: it.id, lang, skipped: routeText ?? "no prompt" };
    const sources = meta.sources.map((s) => ({ ...s, excerpts: [] as string[] }));
    for (const m of prompt.user.matchAll(/<source n="(\d+)"[^>]*>\n([\s\S]*?)\n<\/source>/g)) {
      const s = sources.find((x) => x.n === Number(m[1]));
      if (s) s.excerpts.push(m[2]);
    }
    const officeContext = (prompt.system.match(/WHERE THE PERSON IS:[^\n]*/)?.[0] ?? "") + "\nNew York San Francisco Washington";
    const grade = (text: string) => {
      const scrub = makeScrubber(meta.answerLang as "en");
      const clean = (scrub.push(text) + scrub.flush()).trim();
      const gate = checkAnswer({ text: clean, lang: meta.answerLang as "en", sources, question: `${it.context ?? ""} ${it.question}`, extraContext: officeContext });
      const cited = [...clean.matchAll(/\[(\d{1,2})\]/g)].map((m) => sources.find((s) => s.n === Number(m[1]))?.url).filter(Boolean) as string[];
      const groundingHit = it.grounding_urls.some((g) => cited.some((c) => c.replace(/\/$/, "") === g.replace(/\/$/, "")));
      return { text: clean, gate, citedUrls: [...new Set(cited)], groundingHit };
    };
    const [c, dp, df] = await Promise.all([
      askClaude(MODELS.answer, prompt.system, prompt.user, LIMITS.answerMaxTokens),
      askDeepSeek(pro, prompt.system, prompt.user, LIMITS.answerMaxTokens),
      askDeepSeek(flash, prompt.system, prompt.user, LIMITS.answerMaxTokens),
    ]);
    return {
      id: it.id, lang: meta.answerLang, question: it.question, context: it.context ?? null, where, expected: it.expected_topics, must_not: it.must_not, grounding_urls: it.grounding_urls,
      sources: sources.map((s) => ({ n: s.n, url: s.url, title: s.title, excerpt: s.excerpts.join(" … ").slice(0, 1800) })),
      claude: { model: MODELS.answer, ...c, ...grade(c.text) },
      pro: { model: pro.model, ...dp, ...grade(dp.text) },
      flash: { model: flash.model, ...df, ...grade(df.text) },
    };
  });

  // ── 2. Query rewriting (expand step) ──
  const { expandSystemPrompt } = await import("@/lib/prompts");
  const { parseExpansion } = await import("@/lib/llm");
  const { searchChunks } = await import("@/lib/search");
  const { glossaryQueries, questionTopics } = await import("@/lib/detect");
  const cases = JSON.parse(readFileSync("qa/search-eval.json", "utf8")) as { q: string; lang: string; want: string }[];
  const sys = expandSystemPrompt();
  const queriesOf = (text: string, q: string) => {
    const j = parseExpansion(text);
    const qs = [q];
    for (const k of ["fr", "ar", "en"]) for (const x of (j?.queries?.[k] as unknown[]) ?? []) if (typeof x === "string") qs.push(x);
    return { ok: Boolean(j) && qs.length > 1, lang: typeof j?.lang === "string" ? j.lang : null, qs };
  };
  const hit = (qs: string[], q: string, want: string) =>
    searchChunks([...new Set([...qs, ...glossaryQueries(q)])], 8, { topics: questionTopics(q) }).slice(0, 3).some((h) => new RegExp(want, "i").test(`${h.title} ${h.url}`));
  const expandRows = await pool(cases, 6, async (c) => {
    const [h, f] = await Promise.all([askClaude(MODELS.expand, sys, c.q, 700), askDeepSeek(flash, sys, c.q, 700)]);
    const hq = queriesOf(h.text, c.q);
    const fq = queriesOf(f.text, c.q);
    return {
      q: c.q, lang: c.lang,
      haiku: { ok: hq.ok, lang: hq.lang, hit: hit(hq.qs, c.q, c.want), ms: h.ms, cost: h.cost, error: h.error },
      flash: { ok: fq.ok, lang: fq.lang, hit: hit(fq.qs, c.q, c.want), ms: f.ms, cost: f.cost, error: f.error },
    };
  });

  // ── 3. Short translations ──
  const { translateSystemPrompt } = await import("@/lib/prompts");
  const { corpusById } = await import("@/lib/corpus");
  const docs = [...corpusById().values()].filter((d) => d.text && d.text.length > 800);
  const pick = (re: RegExp, n: number) => docs.filter((d) => re.test(d.text.slice(0, 400))).slice(0, n);
  const samples = [...pick(/[éèàç]/, 4).map((d) => ({ d, to: "en" })), ...pick(/[؀-ۿ]{20}/, 4).map((d) => ({ d, to: "fr" })), ...pick(/[éèàç]/, 4).slice(0, 4).map((d) => ({ d, to: "dz" }))];
  const trRows = await pool(samples, 4, async ({ d, to }) => {
    const text = d.text.slice(0, 1200);
    const s = translateSystemPrompt(to as "en", "full");
    const user = `<document>\n${text}\n</document>\nTranslate this document.`;
    const [c, f] = await Promise.all([askClaude(MODELS.answer, s, user, LIMITS.translateMaxTokens), askDeepSeek(flash, s, user, LIMITS.translateMaxTokens)]);
    return {
      url: d.url, to, source: text,
      claude: { text: c.text, ms: c.ms, cost: c.cost, error: c.error, gate: checkTranslation(text, c.text, to as "en") },
      flash: { text: f.text, ms: f.ms, cost: f.cost, error: f.error, gate: checkTranslation(text, f.text, to as "en") },
    };
  });

  const out = { runId: process.env.EVAL_RUN_ID ?? null, built: new Date().toISOString(), minutes: Math.round((Date.now() - started) / 6000) / 10, models: { claudeAnswer: MODELS.answer, claudeExpand: MODELS.expand, pro: pro.model, flash: flash.model }, answers: answerRows, expand: expandRows, translate: trRows };
  writeFileSync(process.env.EVAL_OUT ?? "model-eval-results.json", JSON.stringify(out));
  console.log(`[model-eval] answers ${answerRows.length}, expand ${expandRows.length}, translate ${trRows.length}, ${out.minutes} min`);
}, 40 * 60_000);
