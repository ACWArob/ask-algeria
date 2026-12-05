#!/usr/bin/env node
/**
 * Runs the DeepSeek-vs-Claude eval (tests/model-eval.test.ts) during a Vercel production build, with the keys
 * already in Vercel's environment (nobody has to copy them anywhere). Only when the commit contains the marker
 * file eval/RUN_ON_BUILD; remove it in the next commit. Never fails the build; hard-stopped after 15 minutes.
 * Results: data/model-eval.json (with a runId), served at /api/health?eval=1 by that deployment.
 */
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";

const OUT = "data/model-eval.json";
const LIMIT_MS = 15 * 60_000;
if (!existsSync("eval/RUN_ON_BUILD")) process.exit(0);
const runId = `${process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local"}-${Date.now()}`;
const fail = (error) => writeFileSync(OUT, JSON.stringify({ runId, error }));
if (process.env.VERCEL_ENV !== "production" && process.env.RUN_MODEL_EVAL_LOCAL !== "1") {
  console.log("[build-eval] marker present but not a production build: skipped");
  process.exit(0);
}
if (!process.env.ANTHROPIC_API_KEY || !process.env.OPENROUTER_API_KEY) {
  fail("missing ANTHROPIC_API_KEY or OPENROUTER_API_KEY at build time");
  process.exit(0);
}
// A stale results file must never pass for this run's results.
rmSync(OUT, { force: true });
console.log(`[build-eval] run ${runId}: model eval (at most 15 minutes)…`);
const child = spawn(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "tests/model-eval.test.ts"], {
  stdio: "inherit",
  env: { ...process.env, RUN_MODEL_EVAL: "1", EVAL_OUT: OUT, EVAL_RUN_ID: runId },
  detached: true,
});
const timer = setTimeout(() => {
  console.log("[build-eval] time limit reached: stopping the eval");
  try {
    process.kill(-child.pid, "SIGKILL"); // the whole process group: no paid calls keep running during next build
  } catch {
    /* already gone */
  }
}, LIMIT_MS);
child.on("exit", (code, signal) => {
  clearTimeout(timer);
  if (!existsSync(OUT)) fail(`eval exited ${code ?? signal}`);
  process.exit(0);
});
