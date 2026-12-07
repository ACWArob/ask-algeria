import { expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";

/**
 * Side-by-side answer eval: DeepSeek (first-choice model) vs Claude on the same prompt and official pages.
 * Skipped unless RUN_ANSWER_EVAL=1. Paid but cheap: both models are reached through OpenRouter with
 * OPENROUTER_API_KEY (Claude at the same list price as Anthropic's API), about $0.002 per question.
 *
 *   RUN_ANSWER_EVAL=1 OPENROUTER_API_KEY=… EVAL_OUT=/tmp/answer-eval.json npx vitest run tests/answer-eval.test.ts
 *
 * Writes every prompt, both answers, latency and the automatic quality-gate result to EVAL_OUT, for grading.
 */
const RUN = process.env.RUN_ANSWER_EVAL === "1";
const OR_MODEL: Record<string, string> = { "claude-haiku-5-5": "anthropic/claude-haiku-5.5", "claude-sonnet-5-5": "anthropic/claude-sonnet-5.5" };

const captured: { system?: string; user?: string; model?: string; ms?: number; usage?: unknown }[] = [];

async function openrouter(model: string, system: string, user: string, maxTokens: number) {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "Content-Type": "application/json", "X-Title": "Ask Algeria eval" },
    body: JSON.stringify({ model: OR_MODEL[model] ?? model, max_tokens: maxTokens, temperature: 0.2, reasoning: { enabled: false }, messages: [{ role: "system", content: system }, { role: "user", content: user }], usage: { include: true } }),
  });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} ${await res.text()}`), { status: res.status });
  const j = await res.json();
  return { text: j.choices?.[0]?.message?.content ?? "", usage: j.usage };
}

vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      create: async (p: { model: string; system: string; max_tokens: number; messages: { content: string }[] }) => {
        const r = await openrouter(p.model, p.system, p.messages[0].content, p.max_tokens);
        return { content: [{ type: "text", text: r.text }], usage: { input_tokens: r.usage?.prompt_tokens ?? 0, output_tokens: r.usage?.completion_tokens ?? 0 } };
      },
      stream: (p: { model: string; system: string; max_tokens: number; messages: { content: string }[] }) => {
        const t0 = Date.now();
        const call = openrouter(p.model, p.system, p.messages[0].content, p.max_tokens);
        const rec: (typeof captured)[number] = { system: p.system, user: p.messages[0].content, model: p.model };
        captured.push(rec);
        return {
          async *[Symbol.asyncIterator]() {
            const r = await call;
            rec.ms = Date.now() - t0;
            rec.usage = r.usage;
            yield { type: "content_block_delta", delta: { type: "text_delta", text: r.text } };
          },
          abort() {},
          finalMessage: async () => ({ usage: { input_tokens: 0, output_tokens: 0 }, stop_reason: "end_turn" }),
        };
      },
    };
    models = { list: async () => ({}) };
  },
}));

it.skipIf(!RUN)("DeepSeek vs Claude on real questions", async () => {
  vi.stubEnv("MOCK_LLM", "0");
  vi.stubEnv("ANSWER_CACHE", "off");
  vi.stubEnv("ANTHROPIC_API_KEY", "via-openrouter");
  vi.stubEnv("AI_DAILY_BUDGET_USD", "5");
  vi.stubEnv("AI_DAILY_PER_IP", "1000");
  vi.stubEnv("AI_HOURLY_PER_IP", "0");
  vi.stubEnv("ANSWER_DEADLINE_MS", "25000");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("PUBLIC_SITE", "");
  vi.stubEnv("AI_PRIMARY_PROVIDER", "off"); // the route runs Claude; DeepSeek gets the identical prompt below
  const { POST } = await import("@/app/api/ask/route");
  const { primaryConfig, callPrimary } = await import("@/lib/primary");
  const { checkAnswer } = await import("@/lib/answer-check");
  const { makeScrubber } = await import("@/lib/scrub");
  const ds = primaryConfig({ ...process.env, AI_PRIMARY_PROVIDER: process.env.EVAL_PRIMARY ?? "openrouter" })!;
  expect(ds).not.toBeNull();

  const cases = JSON.parse(readFileSync("qa/answer-eval.json", "utf8")) as { q: string; lang: "en" | "fr" | "ar" | "dz" }[];
  const only = process.env.EVAL_LIMIT ? cases.slice(0, Number(process.env.EVAL_LIMIT)) : cases;
  const rows: unknown[] = [];
  for (const [i, c] of only.entries()) {
    captured.length = 0;
    const res = await POST(
      new Request("http://eval/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${i}` },
        body: JSON.stringify({ question: c.q, lang: c.lang, buffer: true }),
      }),
    );
    const raw = await res.text();
    const nl = raw.indexOf("\n");
    let meta;
    try {
      meta = JSON.parse(raw.slice(0, nl));
    } catch {
      rows.push({ i, ...c, skipped: `route error: ${raw.slice(0, 120)}` });
      continue;
    }
    const claudeText = raw.slice(nl + 1).replace(/\u0000ERROR/, "").trim();
    const prompt = captured.at(-1);
    if (!prompt?.system || !prompt.user) {
      rows.push({ i, ...c, skipped: "no model call (clarifying question or blocked)", claude: claudeText });
      continue;
    }
    const sources = meta.sources.map((s: { n: number; url: string; title: string }) => ({ ...s, excerpts: [] as string[] }));
    // Excerpts as the model saw them, for the gate and the graders.
    for (const m of prompt.user.matchAll(/<source n="(\d+)"[^>]*>\n([\s\S]*?)\n<\/source>/g)) {
      const s = sources.find((x: { n: number }) => x.n === Number(m[1]));
      if (s) s.excerpts.push(m[2]);
    }
    const t0 = Date.now();
    let dsText = "";
    let dsErr: string | null = null;
    let dsUsage: unknown;
    try {
      const r = await callPrimary(ds, prompt.system, prompt.user, 1400, { timeoutMs: 30_000 });
      const scrub = makeScrubber(meta.answerLang);
      dsText = (scrub.push(r.text) + scrub.flush()).trim();
      dsUsage = r.usage;
      if (r.truncated) dsErr = "truncated";
    } catch (e) {
      dsErr = e instanceof Error ? e.message : String(e);
    }
    const dsMs = Date.now() - t0;
    const gate = (text: string) => checkAnswer({ text, lang: meta.answerLang, sources, question: c.q, extraContext: prompt.system! });
    rows.push({
      i, ...c, answerLang: meta.answerLang, sources, system: prompt.system, user: prompt.user,
      claude: { model: prompt.model, text: claudeText, ms: prompt.ms, usage: prompt.usage, gate: gate(claudeText) },
      deepseek: { model: ds.model, text: dsText, ms: dsMs, usage: dsUsage, error: dsErr, gate: dsErr ? { ok: false, reasons: [dsErr] } : gate(dsText) },
    });
    writeFileSync(process.env.EVAL_OUT ?? "answer-eval-results.json", JSON.stringify(rows, null, 1));
    console.log(`${i + 1}/${only.length} ${c.lang} claude:${(rows.at(-1) as { claude: { gate: { ok: boolean } } }).claude.gate.ok ? "pass" : "FAIL"} deepseek:${(rows.at(-1) as { deepseek: { gate: { ok: boolean; reasons: string[] } } }).deepseek.gate.ok ? "pass" : "FAIL " + (rows.at(-1) as { deepseek: { gate: { reasons: string[] } } }).deepseek.gate.reasons.join("|")} ${dsMs}ms`);
  }
  writeFileSync(process.env.EVAL_OUT ?? "answer-eval-results.json", JSON.stringify(rows, null, 1));
}, 60 * 60_000);
