#!/usr/bin/env node
/**
 * Blind grading files for agents: per question, the question, what the site knew about the person, the official
 * excerpts, and the candidate answers shuffled as A, B, C… The label key goes to <keyFile>, outside the batches.
 * Usage: node scripts/faq/grade-batches.mjs <capture.json.gz> <outDir> <batches> <keyFile> name=answersDir [name=dir…]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

const [file, outDir, nArg, keyFile, ...cands] = process.argv.slice(2);
const dirs = cands.map((c) => c.split("=")).map(([name, dir]) => ({ name, dir }));
const answerOf = (dir, id) => {
  for (const b of existsSync(dir) ? readdirSync(dir) : []) {
    const f = path.join(dir, b, `${id}.md`);
    if (existsSync(f)) return readFileSync(f, "utf8").trim();
  }
  return null;
};
const rows = JSON.parse(gunzipSync(readFileSync(file))).rows.filter((r) => r.kind === "prompt");
const items = rows
  .map((r) => ({ r, answers: dirs.map((d) => ({ name: d.name, text: answerOf(d.dir, r.id) })).filter((a) => a.text) }))
  .filter((x) => x.answers.length === dirs.length);
const n = Number(nArg);
const size = Math.ceil(items.length / n);
const key = {};
items.forEach(({ r, answers }, i) => {
  const shuffled = answers.map((a) => ({ a, s: Math.random() })).sort((x, y) => x.s - y.s).map((x) => x.a);
  key[r.id] = Object.fromEntries(shuffled.map((a, j) => ["ABCDEF"[j], a.name]));
  const office = r.prompt.system.match(/WHERE THE PERSON IS:[^\n]*/)?.[0] ?? "";
  const pages = r.prompt.user.split("<question>")[0];
  const dir = path.join(outDir, `batch-${String(Math.floor(i / size) + 1).padStart(2, "0")}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `${r.id}.md`),
    `===== QUESTION =====\n${r.q}\n\n===== KNOWN CONTEXT (true) =====\n${r.where ? `Saved location: ${JSON.stringify(r.where)}\n` : ""}${office}\n\n===== OFFICIAL EXCERPTS =====\n${pages}\n` +
      shuffled.map((a, j) => `\n===== ANSWER ${"ABCDEF"[j]} =====\n${a.text}\n`).join(""),
  );
});
writeFileSync(keyFile, JSON.stringify(key));
console.log(`[grade-batches] ${items.length} questions → ${n} batches in ${outDir}; key in ${keyFile}`);
