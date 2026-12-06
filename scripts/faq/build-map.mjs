#!/usr/bin/env node
/**
 * qa/common-questions/answers.jsonl (Claude's checked answers) → data/faq.json, the map lib/faq.ts reads.
 * Skips answers whose grading marked them wrong (qa/common-questions/grades.jsonl, from scripts/faq/collect.mjs).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const lines = (f) => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const answers = lines("qa/common-questions/answers.jsonl");
const badGold = new Set(lines("qa/common-questions/grades.jsonl").filter((g) => g.claude && g.claude.ok === false).map((g) => g.id));
// Links the answer's own pages don't back up (a ministry site from memory) never reach other answers.
const cleanUrls = (text, sources) => {
  const ok = new Set(sources.map((s) => new URL(s.url).hostname.replace(/^www\./, "")));
  return text.replace(/\(?https?:\/\/[^\s)\]]+\)?/g, (u) => {
    try {
      return ok.has(new URL(u.replace(/^\(|\)$/g, "")).hostname.replace(/^www\./, "")) ? u : "";
    } catch {
      return "";
    }
  });
};
const office = (w) => (!w ? null : w.in === "dz" ? w.wilaya : [w.city, w.country].filter(Boolean).join(", "));
const out = answers
  .filter((a) => a.answer && !badGold.has(a.id))
  .map((a) => {
    const cited = new Set([...a.answer.matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1])));
    return {
      id: a.id,
      q: a.q,
      lang: a.lang,
      topic: a.topic,
      office: office(a.where) ?? a.office_hint ?? null,
      answerLang: a.answerLang,
      answer: cleanUrls(a.answer, a.sources),
      // Names this entry's office: dropped when the answer is shown to a model as an example (lib/faq.ts).
      officeSentence: a.office_sentence && a.answer.includes(a.office_sentence) ? a.office_sentence : null,
      sources: a.sources.filter((s) => cited.has(s.n)).map((s) => ({ n: s.n, url: s.url, title: s.title })),
    };
  });
writeFileSync("data/faq.json", JSON.stringify(out));
console.log(`[faq-map] ${out.length} checked answers (${badGold.size} excluded by grading)`);
