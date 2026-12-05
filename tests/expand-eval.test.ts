import { expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";

/**
 * Query-rewrite eval: DeepSeek (low-cost model) vs Haiku for the "expand" step (language detection + search
 * queries). Each model rewrites the 181 real-style questions in qa/search-eval.json; the written-answer search then
 * runs on its queries, and a relevant page must be in the top 3. Skipped unless RUN_EXPAND_EVAL=1. Paid but cheap
 * (both models through OpenRouter, about $0.0005 per question):
 *
 *   RUN_EXPAND_EVAL=1 OPENROUTER_API_KEY=… EVAL_OUT=/tmp/expand-eval.json npx vitest run tests/expand-eval.test.ts
 */
const RUN = process.env.RUN_EXPAND_EVAL === "1";

vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      create: async (p: { system: string; max_tokens: number; messages: { content: string }[] }) => {
        const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "Content-Type": "application/json", "X-Title": "Ask Algeria eval" },
          body: JSON.stringify({ model: "anthropic/claude-haiku-5.5", max_tokens: p.max_tokens, reasoning: { enabled: false }, messages: [{ role: "system", content: p.system }, { role: "user", content: p.messages[0].content }], usage: { include: true } }),
        });
        if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`), { status: res.status });
        const j = await res.json();
        return { content: [{ type: "text", text: j.choices?.[0]?.message?.content ?? "" }], usage: { input_tokens: j.usage?.prompt_tokens ?? 0, output_tokens: j.usage?.completion_tokens ?? 0, cost_usd: j.usage?.cost } };
      },
    };
  },
}));

it.skipIf(!RUN)("DeepSeek vs Haiku for query rewriting", async () => {
  vi.stubEnv("MOCK_LLM", "0");
  vi.stubEnv("ANTHROPIC_API_KEY", "via-openrouter");
  vi.stubEnv("AI_DAILY_BUDGET_USD", "5");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("PUBLIC_SITE", "");
  const { expandQuery } = await import("@/lib/llm");
  const { resetPrimary } = await import("@/lib/primary");
  const { searchChunks } = await import("@/lib/search");
  const { glossaryQueries, questionTopics } = await import("@/lib/detect");
  const { LIMITS } = await import("@/lib/config");

  const cases = JSON.parse(readFileSync("qa/search-eval.json", "utf8")) as { q: string; lang: "en" | "fr" | "ar" | "dz"; want: string }[];
  const only = process.env.EVAL_LIMIT ? cases.slice(0, Number(process.env.EVAL_LIMIT)) : cases;
  const top3 = (queries: string[], q: string, re: RegExp) =>
    searchChunks([...new Set([...queries, ...glossaryQueries(q)])], LIMITS.topChunks, { topics: questionTopics(q) })
      .slice(0, 3)
      .some((h) => re.test(`${h.title} ${h.url}`));
  const rows: Record<string, unknown>[] = [];
  const out = process.env.EVAL_OUT ?? "expand-eval-results.json";
  for (const [i, c] of only.entries()) {
    const re = new RegExp(c.want, "i");
    const run = async (who: "deepseek" | "haiku") => {
      vi.stubEnv("AI_PRIMARY_PROVIDER", who === "deepseek" ? "openrouter" : "off");
      resetPrimary();
      const t0 = Date.now();
      const e = await expandQuery(c.q);
      const ms = Date.now() - t0;
      const usedModel = who === "deepseek" ? e.via === "primary" : !e.fellBack;
      return { ms, usedModel, lang: e.lang, queries: e.queries, hit: top3(e.queries, c.q, re), fellBack: Boolean(e.fellBack) };
    };
    const deepseek = await run("deepseek");
    const haiku = await run("haiku");
    const heuristic = top3([c.q], c.q, re);
    rows.push({ i, ...c, heuristic, deepseek, haiku });
    console.log(`${i + 1}/${only.length} ${c.lang} ds:${deepseek.usedModel ? (deepseek.hit ? "hit" : "miss") : "FELLBACK"} haiku:${haiku.usedModel ? (haiku.hit ? "hit" : "miss") : "FELLBACK"} ${deepseek.ms}/${haiku.ms}ms`);
    writeFileSync(out, JSON.stringify(rows, null, 1));
  }
  expect(rows.length).toBe(only.length);
}, 60 * 60_000);
