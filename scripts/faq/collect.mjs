#!/usr/bin/env node
/**
 * Gathers agent outputs into the repo's files.
 *   answers: node scripts/faq/collect.mjs answers <capture.json.gz> <goldDir> [<capture> <goldDir>…] → qa/common-questions/answers.jsonl
 *   grades:  node scripts/faq/collect.mjs grades <gradesDir> <keyFile> <mode> [out]    → qa/common-questions/grades.jsonl (appends)
 */
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

const [cmd, a, b, c, d] = process.argv.slice(2);
const filesIn = (dir) =>
  existsSync(dir)
    ? readdirSync(dir).flatMap((x) =>
        readdirSync(path.join(dir, x)).map((f) => path.join(dir, x, f)),
      )
    : [];

if (cmd === "answers") {
  const pairs = process.argv.slice(3);
  const out = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const rows = new Map(
      JSON.parse(gunzipSync(readFileSync(pairs[i]))).rows.map((r) => [r.id, r]),
    );
    for (const f of filesIn(pairs[i + 1]).filter((f) => f.endsWith(".md"))) {
      const r = rows.get(path.basename(f, ".md"));
      if (!r) continue;
      out.push({
        id: r.id,
        q: r.q,
        lang: r.lang,
        answerLang: r.answerLang,
        topic: r.topic,
        where: r.where,
        office_hint: r.office_hint ?? null,
        office_sentence:
          r.prompt.system.match(
            /Start your answer with exactly this sentence: "([^"]+)"/,
          )?.[1] ?? null,
        sources: r.sources,
        answer: readFileSync(f, "utf8").trim(),
      });
    }
  }
  out.sort((x, y) => x.id.localeCompare(y.id));
  writeFileSync(
    "qa/common-questions/answers.jsonl",
    out.map((x) => JSON.stringify(x)).join("\n") + "\n",
  );
  console.log(`[collect] ${out.length} answers`);
} else if (cmd === "grades") {
  const key = JSON.parse(readFileSync(b, "utf8"));
  const out = d ?? "qa/common-questions/grades.jsonl";
  let n = 0;
  for (const f of filesIn(a).filter((f) => f.endsWith(".md"))) {
    const id = path.basename(f, ".md");
    const txt = readFileSync(f, "utf8");
    let j;
    try {
      j = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
    } catch {
      console.log(`[collect] ${id}: unreadable grade`);
      continue;
    }
    const row = { id, mode: c };
    for (const [label, name] of Object.entries(key[id] ?? {})) {
      const g = j[label];
      if (g) row[name] = { ...g, ok: g.correct >= 1 && !g.misleading };
    }
    appendFileSync(out, JSON.stringify(row) + "\n");
    n++;
  }
  console.log(`[collect] ${n} grades (${c})`);
}
