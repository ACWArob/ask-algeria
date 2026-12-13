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
    // Answers withdrawn because an official rule or fee changed after they were written (data/faq-withdrawn.json): never
    // served. An unreadable withdrawal list serves no answer at all (fail closed).
    const withdrawnFile = path.join(process.cwd(), "data", "faq-withdrawn.json");
    if (existsSync(withdrawnFile)) {
      try {
        const withdrawn = JSON.parse(readFileSync(withdrawnFile, "utf8")) as Record<string, string>;
        entries = entries.filter((e) => !Object.hasOwn(withdrawn, e.id));
      } catch (err) {
        console.error("[faq] could not read data/faq-withdrawn.json, serving no stored answers:", err);
        entries = [];
      }
    }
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

/** The city part of a place or office ("Lyon, France" → "lyon"), compared whole: "Mila" is not "Milan". */
const cityOf = (s: string) => s.split(",")[0].trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** An answer that names a particular consulate or embassy ("…Consulate General of Algeria in Bordeaux…"). */
const NAMES_OFFICE = /(?:[Cc]onsulat|[Cc]onsulate|[Aa]mbassade|[Ee]mbassy)[^.\n]{0,40}?(?:\s(?:à|a|in|de|of|en)\s+|\sd')(?!Alg[ée]rie|Algeria|l'Alg)\p{Lu}|(?:قنصلية|سفارة)[^.\n]{0,30}?في\s+(?!الجزائر)\p{L}/u;

/**
 * Whether a checked answer may be shown as an example to someone at this office (city, or "" when unknown): only
 * answers written for the same office city, or for no office at all and naming none. Another consulate's rules shown
 * as a worked example get copied (the 2026-12-04 "Colorado is covered by San Francisco" answer).
 */
function exampleFits(e: FaqEntry, place: string): boolean {
  if (e.office) return Boolean(place) && cityOf(e.office) === place;
  return !e.officeSentence && !NAMES_OFFICE.test(e.answer);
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
  const place = opts.place ? cityOf(opts.place) : "";
  let ranked = [...scores.entries()]
    .filter(([i]) => !opts.exclude?.has(entries[i].id) && exampleFits(entries[i], place))
    .map(([i, s]) => {
      const e = entries[i];
      const sameTopic = Boolean(opts.topics?.some((t) => topics[i].includes(t)));
      let score = s;
      if (sameTopic) score *= 1.5;
      // Same office only counts for the same procedure (a Marseille SIM card says nothing about Marseille passports).
      if (sameTopic && place && e.office) score *= 1.3;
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

// Greetings and politeness only: the one difference a repeat may have. Everything else (numbers, the Arabic negation
// "ما", which normalizeTerm drops as a stopword) is kept, so "4 mois"/"9 mois" or "ما درت"/"درت" never meet.
const FILLER = new Set(["bonjour", "salut", "salam", "slm", "hello", "hi", "please", "svp", "merci", "thanks", "thank", "السلام", "سلام", "عليكم", "مرحبا", "شكرا"]);
const KEEP = new Set(["ما", "لا", "ma"]); // "ma" is also the Arabizi negation (ma khedmetch), not only French "my"
const termSeq = (text: string) =>
  text
    .split(/[^\p{L}\p{N}']+/u)
    .map((t) => (/^\p{N}+$/u.test(t) || KEEP.has(t) ? t : normalizeTerm(t)))
    .filter((t): t is string => Boolean(t) && !FILLER.has(t as string));

/**
 * Asked before: a stored question with the same words in the same order (case, punctuation, accents, stopwords and
 * greetings aside), answered in the same language, for the same office city (or both without one). Strict on purpose:
 * one changed word (mother → daughter, expired → stolen, 7 → 17 years, a negation) can change the answer, and those
 * go to the model with the closest checked answers instead (matchFaq). An answer written for a named office but stored
 * without one is never served.
 */
export function knownAnswer(question: string, opts: { lang: string; place?: string | null; exclude?: Set<string> }): FaqEntry | null {
  const { entries } = load();
  const seq = termSeq(question);
  if (seq.length < 3) return null;
  const q = seq.join(" ");
  const place = opts.place ? cityOf(opts.place) : null;
  for (const e of entries) {
    if (e.answerLang !== opts.lang || opts.exclude?.has(e.id)) continue;
    if (place ? !e.office || cityOf(e.office) !== place : e.office !== null || e.officeSentence) continue;
    if (termSeq(e.q).join(" ") === q) return e;
  }
  return null;
}
