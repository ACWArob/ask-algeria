import "server-only";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import MiniSearch from "minisearch";
import { normalizeTerm } from "@/lib/search-core.mjs";
import { questionTopics } from "@/lib/detect";

/**
 * The common-questions map (data/faq.json): real, nuanced questions, each with the answer Claude wrote from the
 * official pages and the pages it used. For a new question the closest checked answers are shown to the answering
 * model (DeepSeek or Claude) as worked examples, together with their pages. Built by scripts/faq/build-map.mjs.
 */
export interface FaqEntry {
  id: string;
  q: string;
  lang: string;
  /** The language the answer is written in (en, fr, ar, dz). */
  answerLang: string;
  topic: string;
  /** The office or wilaya the answer was written for, e.g. "Paris, France" or "Oran"; null when none. */
  office: string | null;
  answer: string;
  /** The answer's first sentence naming its office, if any: dropped when the answer is shown as an example. */
  officeSentence: string | null;
  /** The pages the answer cited, with the citation number it used for each. */
  sources: { n: number; url: string; title: string }[];
}

let cache: { entries: FaqEntry[]; topics: string[][]; index: MiniSearch<FaqEntry & { idx: number }> } | null = null;

function load() {
  if (cache) return cache;
  const file = path.join(process.cwd(), "data", "faq.json");
  let entries: FaqEntry[] = [];
  try {
    entries = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as FaqEntry[]) : [];
  } catch (err) {
    console.error("[faq] could not read data/faq.json:", err);
  }
  const index = new MiniSearch<FaqEntry & { idx: number }>({
    idField: "idx",
    fields: ["q", "answer"],
    processTerm: (t) => normalizeTerm(t) ?? null,
    searchOptions: { boost: { q: 3, answer: 0.4 }, fuzzy: 0.15, prefix: true, combineWith: "OR" },
  });
  index.addAll(entries.map((e, idx) => ({ ...e, idx })));
  // The site's own topic detection, so a new question and a stored one are compared in the same terms.
  const topics = entries.map((e) => [e.topic, ...questionTopics(e.q)]);
  cache = { entries, topics, index };
  return cache;
}

export function faqEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.FAQ_EXAMPLES === "1" || env.FAQ_EXAMPLES === "true";
}

/**
 * The k closest checked answers for these search queries (the question plus its FR/AR/EN rewrites). Same topic and
 * same office rank higher; weak matches (under 35% of the best score) are dropped. `exclude` keeps an eval honest.
 */
export function matchFaq(queries: string[], opts: { topics?: string[]; place?: string | null; exclude?: Set<string> } = {}, k = 3): FaqEntry[] {
  const { entries, topics, index } = load();
  if (!entries.length) return [];
  const scores = new Map<number, number>();
  for (const q of queries) {
    for (const r of index.search(q)) scores.set(r.id as number, (scores.get(r.id as number) ?? 0) + r.score);
  }
  const place = opts.place?.toLowerCase() ?? "";
  let ranked = [...scores.entries()]
    .filter(([i]) => !opts.exclude?.has(entries[i].id))
    .map(([i, s]) => {
      const e = entries[i];
      const sameTopic = Boolean(opts.topics?.some((t) => topics[i].includes(t)));
      let score = s;
      if (sameTopic) score *= 1.5;
      // Same office only counts for the same procedure (a Marseille SIM card says nothing about Marseille passports).
      if (sameTopic && place && e.office && e.office.toLowerCase().includes(place)) score *= 1.3;
      return { e, score, sameTopic };
    })
    .sort((a, b) => b.score - a.score);
  // When some checked answers are about the question's own procedure, use only those.
  if (ranked.some((r) => r.sameTopic)) ranked = ranked.filter((r) => r.sameTopic);
  const top = ranked[0]?.score ?? 0;
  return ranked.filter((r) => r.score >= top * 0.35).slice(0, k).map((r) => r.e);
}

/**
 * An example answer for the prompt, its citations renumbered to this prompt's sources. A citation to a page this
 * prompt doesn't carry is removed, so an uncited sentence marks a fact the model can't verify here.
 */
export function exampleText(e: FaqEntry, numberFor: (url: string) => number | null): string {
  return (e.officeSentence ? e.answer.replace(e.officeSentence, "") : e.answer)
    .replace(/\s?(\[\d{1,2}\])+/g, (run) => {
      const nums = [...run.matchAll(/\[(\d{1,2})\]/g)]
        .map((m) => e.sources.find((s) => s.n === Number(m[1])))
        .map((s) => (s ? numberFor(s.url) : null))
        .filter((n): n is number => n != null);
      return nums.length ? ` ${[...new Set(nums)].map((n) => `[${n}]`).join("")}` : "";
    })
    .trim();
}

const terms = (text: string) => new Set(text.split(/[^\p{L}\p{N}']+/u).map((t) => normalizeTerm(t)).filter((t): t is string => Boolean(t)));

/**
 * Asked before: a stored question that is nearly the same words (at least 80% shared terms), answered in the same
 * language, for the same office (or both without one). Strict on purpose: a near miss in a nuanced question can
 * change the answer, and those go to the model with the closest checked answers instead (matchFaq).
 */
export function knownAnswer(question: string, opts: { lang: string; place?: string | null; exclude?: Set<string> }): FaqEntry | null {
  const { entries } = load();
  const q = terms(question);
  if (q.size < 3) return null;
  const place = opts.place?.toLowerCase() ?? null;
  let best: { e: FaqEntry; sim: number } | null = null;
  for (const e of entries) {
    if (e.answerLang !== opts.lang || opts.exclude?.has(e.id)) continue;
    const office = e.office?.toLowerCase() ?? null;
    if (place ? !office?.includes(place) : office !== null) continue;
    const t = terms(e.q);
    let shared = 0;
    for (const x of q) if (t.has(x)) shared++;
    const sim = shared / (q.size + t.size - shared);
    if (sim >= 0.8 && (!best || sim > best.sim)) best = { e, sim };
  }
  return best?.e ?? null;
}
