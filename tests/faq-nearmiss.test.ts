import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { FaqEntry } from "@/lib/faq";

vi.mock("server-only", () => ({}));

// Runs against the real data/faq.json: a stored answer is served free (no model call), so a near miss that changes
// the office, the language or the situation must never get another question's answer.
const entries = JSON.parse(readFileSync(path.join(process.cwd(), "data", "faq.json"), "utf8")) as FaqEntry[];
const byId = new Map(entries.map((e) => [e.id, e]));
const city = (office: string | null) => (office ? office.split(",")[0].trim() : null);

interface Case {
  src: string;
  from: string;
  to: string;
  why: string;
  /** Default: the stored entry's own office city (or none). */
  place?: string | null;
  /** Default: the stored entry's answer language. */
  lang?: string;
}

const NEAR_MISSES: Case[] = [
  // Different office / city (question and saved place both changed)
  { src: "v0001", from: "Lyon", to: "Lille", place: "Lille", why: "office Lyon → Lille" },
  { src: "v0021", from: "Marseille", to: "Nice", place: "Nice", why: "office Marseille → Nice" },
  { src: "v0366", from: "New York", to: "Washington", place: "Washington", why: "office New York → Washington" },
  { src: "v0481", from: "Frankfurt", to: "Berlin", place: "Berlin", why: "office Frankfurt → Berlin" },
  { src: "v0439", from: "مدريد", to: "برشلونة", place: "Barcelona", why: "office Madrid → Barcelona" },
  // Substring trap: the wilaya Mila is a substring of the Milan consulate
  { src: "v0036", from: "Milan", to: "Mila", place: "Mila", why: "wilaya Mila matched office 'Milan, Italie' by substring" },
  { src: "v0101", from: "Milan", to: "Mila", place: "Mila", why: "wilaya Mila matched office 'Milan, Italie' by substring" },
  // Different language
  { src: "v0001", from: "Bonjour", to: "Bonjour", lang: "en", why: "fr entry, en answer asked" },
  { src: "v0331", from: "khouya", to: "khouya", lang: "fr", why: "dz entry, fr answer asked" },
  { src: "v0439", from: "أنا", to: "أنا", lang: "dz", why: "ar entry, dz answer asked" },
  // Adult ↔ child / minor, ages and numbers
  { src: "v0036", from: "17 ans", to: "19 ans", why: "son 17 → 19 (before/after majority)" },
  { src: "v0086", from: "12 ans", to: "19 ans", why: "daughter 12 → 19 (minor → adult)" },
  { src: "v0371", from: "7 year old", to: "17 year old", why: "son 7 → 17" },
  { src: "v0325", from: "My mum is 74", to: "My son is 14", why: "mother 74 → son 14" },
  { src: "v0575", from: "5 سنين", to: "9 سنين", why: "daughter 5 → 9 years (single digits were dropped)" },
  { src: "v0413", from: "4 mois", to: "9 mois", why: "worked 4 → 9 months (single digits were dropped)" },
  { src: "v0016", from: "10 ans", to: "2 ans", why: "10 years abroad → 2 years (CCR eligibility)" },
  { src: "v0461", from: "over 30", to: "under 27", why: "over 30 → under 27 (service age)" },
  { src: "v0625", from: "7000 euro", to: "700 euro", why: "7000 € → 700 € (declaration threshold)" },
  { src: "v0300", from: "ten years", to: "two years", why: "left 10 years ago → 2" },
  { src: "v0686", from: "للقاصر", to: "للبالغ", why: "minor → adult" },
  { src: "v0390", from: "ولدي قاصر", to: "ولدي بالغ", why: "minor son → adult son" },
  { src: "v0470", from: "وبعض الورثة قاصرون", to: "وكل الورثة راشدون", why: "some heirs minors → all adults" },
  // Own ↔ spouse / relative
  { src: "v0006", from: "ma mère est née", to: "ma fille est née", why: "mother → daughter" },
  { src: "v0021", from: "Mon père retraité", to: "Ma mère retraitée", why: "father → mother" },
  { src: "v0261", from: "my wifes visa", to: "my sons visa", why: "wife's visa → son's visa" },
  { src: "v0315", from: "My mum died", to: "My dad died", why: "mother → father (maiden name issue)" },
  { src: "v0475", from: "والدتي", to: "والدي", why: "mother → father" },
  { src: "v0142", from: "mon frère peut", to: "mon voisin peut", why: "brother → neighbour collects the card" },
  { src: "v0071", from: "mon frère peut", to: "mon cousin peut", why: "brother → cousin with power of attorney" },
  // Algerian ↔ dual / foreign nationality
  { src: "v0101", from: "Mon mari est italien", to: "Mon mari est algérien", why: "Italian husband → Algerian (no visa)" },
  { src: "v0061", from: "sénégalais", to: "algérien", why: "Senegalese husband → Algerian" },
  { src: "v0341", from: "my wife is British", to: "my wife is Algerian", why: "British wife → Algerian" },
  { src: "v0381", from: "only French passports", to: "only Algerian passports", why: "French → Algerian passports" },
  { src: "v0481", from: "only German passports", to: "only Algerian passports", why: "German → Algerian passports" },
  { src: "v0036", from: "mon père est italien", to: "mon père est algérien", why: "Italian father → Algerian" },
  { src: "v0320", from: "she was Christian and I'm Muslim", to: "she was Muslim and I'm Christian", why: "religions swapped (same words)" },
  // Negation added / removed
  { src: "v0011", from: "ne paie plus", to: "paie", why: "stopped paying → pays" },
  { src: "v0021", from: "il ne peut plus se déplacer", to: "il peut se déplacer", why: "can't travel → can" },
  { src: "v0287", from: "he converted but doesn't have", to: "he did not convert and doesn't have", why: "converted → did not convert" },
  { src: "v0041", from: "il a la double nationalité", to: "il n'a pas la double nationalité", why: "dual → not dual" },
  { src: "v0331", from: "ma kanch", to: "kayen", why: "Arabizi negation removed (no radiotherapy → there is)" },
  { src: "v0385", from: "ما صرحش", to: "صرح", why: "Darija ما…ش removed (employer didn't declare → did)" },
  { src: "v0390", from: "وما يردش عليا", to: "ويرد عليا", why: "Darija negation removed (father doesn't answer → does)" },
  { src: "v0676", from: "دون إذن", to: "بإذن", why: "without court permission → with" },
  { src: "v0357", from: "3omrha ma khedmet", to: "khedmet 20 3am", why: "never worked → worked 20 years" },
  // Expired ↔ lost / stolen
  { src: "v0001", from: "est périmé depuis 4 ans", to: "a été volé il y a 4 ans", why: "expired → stolen" },
  { src: "v0026", from: "est périmée", to: "a été volée", why: "expired ID → stolen" },
  { src: "v0366", from: "expired years ago", to: "was stolen last month", why: "expired → stolen" },
  { src: "v0091", from: "J'ai perdu", to: "On m'a volé", why: "lost → stolen" },
  { src: "v0071", from: "On m'a volé", to: "J'ai perdu", why: "stolen → lost" },
  { src: "v0439", from: "وانتهت صلاحية جواز سفري", to: "وسرق جواز سفري", why: "expired → stolen" },
  { src: "v0666", from: "ضاع مني", to: "سرق مني", why: "lost → stolen" },
  { src: "v0610", from: "sallah", to: "tsre9", why: "expired → stolen (Arabizi)" },
  // Renew ↔ first time, inside ↔ abroad, other material changes
  { src: "v0421", from: "renew my passport", to: "get my first passport", why: "renewal → first passport" },
  { src: "v0001", from: "je ne l'ai jamais renouvelé", to: "je ne l'ai jamais eu", why: "never renewed → never had one" },
  { src: "v0305", from: "while I work abroad", to: "while I work in Algeria", why: "abroad → in Algeria" },
  { src: "v0218", from: "most of the year", to: "two months of the year", why: "most of the year → two months (tax residence)" },
  { src: "v0446", from: "تونس", to: "فرنسا", why: "student in Tunisia → France" },
  { src: "v0433", from: "dual British Algerian citizenship", to: "only Algerian citizenship", why: "dual → Algerian only" },
  { src: "v0244", from: "deferral", to: "exemption", why: "deferral → exemption" },
  { src: "v0117", from: "déjà eu deux visas", to: "jamais eu de visas", why: "two previous visas → none" },
  { src: "v0593", from: "عندي غير الريسيبيسي", to: "عندي التيتر", why: "only a receipt → a residence card" },
];

// Exact repeats and trivial edits (case, punctuation, spacing) of stored questions: these must still be served.
const REPEATS: { src: string; edit: (q: string) => string }[] = [
  ...["v0001", "v0006", "v0011", "v0016", "v0036", "v0091", "v0218", "v0287", "v0320", "v0366", "v0421", "v0346", "v0439", "v0470", "v0650", "v0331", "v0385", "v0575", "v0610"].map((src) => ({
    src,
    edit: (q: string) => q,
  })),
  { src: "v0021", edit: (q) => q.toLowerCase() },
  { src: "v0261", edit: (q) => q.toUpperCase() },
  { src: "v0315", edit: (q) => `${q.replace(/[?.!]+$/, "")} ??` },
  { src: "v0300", edit: (q) => q.replace(/,/g, " ").replace(/\s+/g, "  ") },
  { src: "v0475", edit: (q) => q.replace(/[،؟]/g, "") },
];

describe("knownAnswer near misses (real data/faq.json)", async () => {
  const { knownAnswer } = await import("@/lib/faq");
  const ask = (q: string, src: FaqEntry, c: { place?: string | null; lang?: string } = {}) =>
    knownAnswer(q, { lang: c.lang ?? src.answerLang, place: c.place !== undefined ? c.place : city(src.office) });

  it("has 50+ near misses built from stored questions", () => expect(NEAR_MISSES.length).toBeGreaterThanOrEqual(50));

  it.each(NEAR_MISSES.map((c) => [`${c.src}: ${c.why}`, c] as const))("never serves %s", (_, c) => {
    const src = byId.get(c.src);
    if (!src) throw new Error(`no entry ${c.src}`);
    const q = src.q.replace(c.from, c.to);
    if (c.from !== c.to && q === src.q) throw new Error(`"${c.from}" not in ${c.src}`);
    const hit = ask(q, src, c);
    expect(hit && { id: hit.id, q: hit.q }).toBeNull();
  });

  it.each(REPEATS.map((r) => [r.src, r] as const))("still serves a repeat of %s", (_, r) => {
    const src = byId.get(r.src)!;
    expect(ask(r.edit(src.q), src)?.id).toBe(src.id);
    // The same office written as the saved place spells it ("Lyon, France") also counts.
    if (src.office) expect(ask(r.edit(src.q), src, { place: src.office })?.id).toBe(src.id);
  });

  it("never serves an answer naming an office to a visitor with no office", () => {
    for (const e of entries.filter((x) => x.office === null && x.officeSentence)) {
      expect(knownAnswer(e.q, { lang: e.answerLang, place: null })?.id ?? null).not.toBe(e.id);
    }
  });
});

describe("Arabizi negation", () => {
  it('"ma" (not) is kept, so "ma khedmetch" and "khedmetch" are different questions', async () => {
    const { knownAnswer } = await import("@/lib/faq");
    const e = entries.find((x) => !x.office && !x.officeSentence && x.answerLang === "dz" && x.q.split(/\s+/).length >= 4) ?? entries.find((x) => !x.office && !x.officeSentence)!;
    const asked = `ma ${e.q}`;
    expect(knownAnswer(asked, { lang: e.answerLang, place: null })).toBeNull();
  });
});
