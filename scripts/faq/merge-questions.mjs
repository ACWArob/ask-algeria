#!/usr/bin/env node
/**
 * qa/common-questions/web.json + variants-*.json → questions.json (1,000 at most: variants
 * round-robin by topic; every variant is kept so ids never move).
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const DIR = "qa/common-questions";
const read = (f) => (existsSync(`${DIR}/${f}`) ? JSON.parse(readFileSync(`${DIR}/${f}`, "utf8")) : []);
const key = (q) => q.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const seen = new Set();
const uniq = (list, origin) =>
  list.filter((x) => x?.q && !seen.has(key(x.q)) && seen.add(key(x.q))).map((x) => ({ q: x.q.trim(), lang: x.lang, topic: x.topic, office_hint: x.office_hint ?? null, origin, source_url: x.source_url ?? null }));

const webAll = uniq(read("web.json"), "web");
const variants = uniq(readdirSync(DIR).filter((f) => /^variants-.*\.json$/.test(f)).flatMap((f) => read(f)), "variant");
const byTopic = new Map();
for (const v of variants) byTopic.set(v.topic, [...(byTopic.get(v.topic) ?? []), v]);
const picked = [];
// Every variant is kept (their ids must not move); web questions fill the rest up to 1,000.
while ([...byTopic.values()].some((l) => l.length)) {
  for (const l of byTopic.values()) if (l.length) picked.push(l.shift());
}
const web = webAll.slice(0, Math.max(0, 1000 - picked.length));
// Ids stay stable whichever list arrives first: w0001… for web questions, v0001… for variants.
const tag = (list, p) => list.map((x, i) => ({ id: `${p}${String(i + 1).padStart(4, "0")}`, ...x }));
const all = [...tag(web, "w"), ...tag(picked, "v")];
writeFileSync(`${DIR}/questions.json`, JSON.stringify(all, null, 1));

const count = (k) => Object.entries(all.reduce((m, x) => ((m[x[k]] = (m[x[k]] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
console.log(`[faq] ${all.length} questions (web ${web.length}, variants ${picked.length})`);
console.log("lang", count("lang"));
console.log("topic", count("topic"));
