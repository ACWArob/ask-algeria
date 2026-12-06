#!/usr/bin/env node
/**
 * Splits captured prompts (faq-eval.json.gz, kind "prompt") into batch files for answering agents:
 * <outDir>/batch-NN/<id>.md, each with the system prompt and the user prompt (one file per question, so agents
 * never meet a giant line).
 * Usage: node scripts/faq/batches.mjs <faq-eval.json.gz> <outDir> <batches> [--ids eval/faq-holdout.json]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const [file, outDir, nArg] = process.argv.slice(2);
const idsFile = process.argv.includes("--ids") ? process.argv[process.argv.indexOf("--ids") + 1] : null;
const only = idsFile ? new Set(JSON.parse(readFileSync(idsFile, "utf8"))) : null;
const rows = JSON.parse(gunzipSync(readFileSync(file))).rows.filter((r) => r.kind === "prompt" && (!only || only.has(r.id)));
const n = Number(nArg);
mkdirSync(outDir, { recursive: true });
const size = Math.ceil(rows.length / n);
for (let b = 0; b < n; b++) {
  const part = rows.slice(b * size, (b + 1) * size);
  if (!part.length) continue;
  const dir = `${outDir}/batch-${String(b + 1).padStart(2, "0")}`;
  mkdirSync(dir, { recursive: true });
  for (const r of part) writeFileSync(`${dir}/${r.id}.md`, `===== SYSTEM (your instructions) =====\n${r.prompt.system}\n\n===== USER (the message to answer) =====\n${r.prompt.user}\n`);
}
console.log(`[batches] ${rows.length} prompts → ${n} batches of ≤${size} in ${outDir}`);
