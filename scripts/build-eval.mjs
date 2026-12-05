#!/usr/bin/env node
/**
 * Runs the DeepSeek-vs-Claude eval (tests/model-eval.test.ts) during a Vercel production build, with the keys
 * already in Vercel's environment (nobody has to copy them anywhere). Only when the commit contains the marker
 * file eval/RUN_ON_BUILD; remove it in the next commit. Never fails the build. Results: data/model-eval.json,
 * served at /api/health?eval=1 by that deployment.
 */
import { existsSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const OUT = "data/model-eval.json";
if (!existsSync("eval/RUN_ON_BUILD")) process.exit(0);
if (process.env.VERCEL_ENV !== "production" && process.env.RUN_MODEL_EVAL_LOCAL !== "1") {
  console.log("[build-eval] marker present but not a production build: skipped");
  process.exit(0);
}
if (!process.env.ANTHROPIC_API_KEY || !process.env.OPENROUTER_API_KEY) {
  writeFileSync(OUT, JSON.stringify({ error: "missing ANTHROPIC_API_KEY or OPENROUTER_API_KEY at build time" }));
  process.exit(0);
}
console.log("[build-eval] running the model eval (about 10 minutes)…");
const r = spawnSync("npx", ["vitest", "run", "tests/model-eval.test.ts"], {
  stdio: "inherit",
  env: { ...process.env, RUN_MODEL_EVAL: "1", EVAL_OUT: OUT },
  timeout: 30 * 60_000,
});
if (r.status !== 0 && !existsSync(OUT)) writeFileSync(OUT, JSON.stringify({ error: `eval exited ${r.status ?? r.signal}` }));
process.exit(0);
