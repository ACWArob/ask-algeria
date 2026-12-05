/**
 * Quality gate for a written answer (or translation) from the first-choice model, before anyone sees it.
 * Any failure → the caller asks Claude instead. Checks are cheap and deterministic:
 *   - not empty, right script, right language (English vs French; Darija vs Modern Standard Arabic)
 *   - cites the official pages it was given, and only those numbers
 *   - every fee, date, phone or other number appears in the official pages (or the question)
 *   - every link is an official site or one of the given pages
 *   - every named consulate/embassy city appears in the pages or the WHERE line
 */
import type { Locale } from "@/lib/i18n";
import { isOfficialUrl } from "@/lib/official-hosts";

export interface CheckSource {
  n: number;
  url: string;
  title?: string;
  excerpts: string[];
}

export interface CheckResult {
  ok: boolean;
  reasons: string[];
}

/** True when the start of an answer is in the wrong script for the reply language. */
export function wrongScript(text: string, lang: Locale): boolean {
  const arabic = (text.match(/[؀-ۿ]/g) ?? []).length;
  const latin = (text.match(/[A-Za-zÀ-ÿ]/g) ?? []).length;
  if (arabic + latin < 40) return false;
  const share = arabic / (arabic + latin);
  return lang === "ar" || lang === "dz" ? share < 0.4 : share > 0.6;
}

const words = (text: string, list: string[]) => {
  const set = new Set(list);
  return (text.toLowerCase().match(/[a-zà-ÿ']+/g) ?? []).filter((w) => set.has(w)).length;
};
const EN = ["the", "and", "you", "your", "for", "with", "is", "are", "of", "to", "at", "on", "from", "this", "must", "can"];
const FR = ["le", "la", "les", "des", "du", "et", "vous", "votre", "pour", "avec", "est", "sont", "au", "aux", "sur", "une", "doit"];
/** Everyday Algerian words; Modern Standard Arabic rarely uses them. */
const DARIJA = /(?:^|[\s(«"'،.])(?:و|ب|ل|ف)?(واش|كيفاش|وشنو|راني|راك|راكي|راهو|راهي|راهم|بزاف|ماشي|علاش|وقتاش|شحال|تاع|نتاع|تاعك|تاعها|تاعو|باش|لازمك|نحب|حاب|ديرو?|تدير|تديري|كاش|بلاك|دروك|درك|ضرك|مازال|برك|هادا|هادي|هاد|نتوما|حنا|تجيب|كيما|ديما|بصح|قولي|سقسي|بلاصة|الكونيكسيون)(?=$|[\s؟?!.,،:)»"'])/g;
const darijaCount = (t: string) => (t.match(DARIJA) ?? []).length;

/** Right language and register for the reply. Returns a reason, or null. */
export function languageProblem(raw: string, lang: Locale): string | null {
  // Links, citations and Markdown don't count toward the language.
  const text = raw.replace(URL_RE, " ").replace(/\[\d{1,2}\]/g, " ");
  if (wrongScript(text.slice(0, 600), lang) || wrongScript(text, lang)) return "wrong_script";
  if (lang === "en" || lang === "fr") {
    const en = words(text, EN);
    const fr = words(text, FR);
    if (en + fr >= 8 && (lang === "en" ? fr > en : en > fr)) return "wrong_language";
  }
  const arabicChars = (text.match(/[؀-ۿ]/g) ?? []).length;
  if (lang === "dz" && arabicChars > 150 && darijaCount(text) < 2) return "not_darija";
  if (lang === "ar" && darijaCount(text) >= 6) return "darija_not_msa";
  return null;
}

const DIGITS: Record<string, string> = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9", "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9" };
const westernDigits = (s: string) => s.replace(/[٠-٩۰-۹]/g, (d) => DIGITS[d]);
const URL_RE = /https?:\/\/[^\s)\]>"'«»]+/g;

/** Reference numbers plus each adjacent pair joined, so "09h30" covers "09:30" and "10 000" written as "10000". */
function refNumbers(text: string): Set<string> {
  const t = numberTokensAll(text);
  return new Set([...t, ...t.slice(1).map((d, i) => t[i] + d)]);
}
function numberTokensAll(text: string): string[] {
  const s = westernDigits(text).replace(URL_RE, " ");
  return (s.match(/\d(?:[\d\u00a0\u202f .,/:-]?\d)*/g) ?? []).map((m) => m.replace(/\D/g, ""));
}

/** Numbers of 2+ digits, separators inside them removed ("10 000" → "10000", "+213 21 …" → "21321…"). */
export function numberTokens(text: string): string[] {
  const t = westernDigits(text).replace(URL_RE, " ");
  return (t.match(/\d(?:[\d   .,/:-]?\d)*/g) ?? []).map((m) => m.replace(/\D/g, "")).filter((d) => d.length >= 2);
}

/** Bare host + path of a link, for comparing. */
const normUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, "").replace(/[.,;:!?]+$/, "").replace(/\/+$/, "").toLowerCase();

/** Office names: "Consulate General of Algeria in Lyon", "Consulat d'Algérie à Lyon", "Embassy … in Paris". */
const CITY = "([A-Z][\\p{L}'’-]+(?:[ -][A-Z][\\p{L}'’-]+){0,2})";
const OFFICE_RE = [
  new RegExp(`\\b[Cc]onsulate(?: [Gg]eneral)?(?: of [Aa]lgeria)? in ${CITY}`, "gu"),
  new RegExp(`\\b[Ee]mbassy(?: of [Aa]lgeria)? in ${CITY}`, "gu"),
  new RegExp(`\\b[Cc]onsulat(?: [Gg][ée]n[ée]ral)?(?: d['’][Aa]lg[ée]rie)? à ${CITY}`, "gu"),
  new RegExp(`\\b[Aa]mbassade(?: d['’][Aa]lg[ée]rie)? à ${CITY}`, "gu"),
];
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export interface AnswerCheckInput {
  text: string;
  lang: Locale;
  sources: CheckSource[];
  question?: string;
  /** Only the WHERE line (place, office name, country) and the fallback site list: not the whole system prompt. */
  extraContext?: string;
}

export function checkAnswer({ text, lang, sources, question = "", extraContext = "" }: AnswerCheckInput): CheckResult {
  const reasons: string[] = [];
  const body = text.trim();
  if (body.length < 60) return { ok: false, reasons: ["too_short"] };

  const lp = languageProblem(body, lang);
  if (lp) reasons.push(lp);

  // Citations: only [n] for the given pages, and at least one when pages were given.
  const cited = [...body.matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1]));
  const valid = new Set(sources.map((s) => s.n));
  if (cited.some((n) => !valid.has(n))) reasons.push("bad_citation");
  if (sources.length > 0 && !cited.length) reasons.push("no_citation");

  // Numbers must come from the pages (fees, dates, deadlines, phone numbers, ages, durations).
  const ref = `${sources.map((s) => `${s.title ?? ""}\n${s.excerpts.join("\n")}\n${s.url}`).join("\n")}\n${question}\n${extraContext}`;
  const refAll = refNumbers(ref);
  const withoutCitations = body.replace(/\[\d{1,2}\]/g, " ");
  const unknownNumbers = numberTokens(withoutCitations).filter((d) => !refAll.has(d));
  if (unknownNumbers.length) reasons.push(`ungrounded_number:${[...new Set(unknownNumbers)].slice(0, 3).join(",")}`);
  // Short durations ("2–4 weeks", "3 jours", "5 أيام") are single digits but just as much a fact as a fee.
  const DUR = /(\d+)\s*(?:[–-]\s*(\d+)\s*)?(?:days?|weeks?|months?|years?|working days|jours?|semaines?|mois|ans?|ann[ée]es?|يوما?|أيام|ايام|أسبوع|اسبوع|أسابيع|اسابيع|شهر|أشهر|اشهر|شهور|سنة|سنوات|سنين|نهار|جمعة|جمعات)(?![\p{L}])/giu;
  // A duration must match a duration on the pages (same number next to a time unit), not just any digit there.
  const durNums = (t: string) => [...westernDigits(t).matchAll(DUR)].flatMap((m) => [m[1], m[2]].filter(Boolean) as string[]);
  const refDur = new Set(durNums(ref));
  const badDur = durNums(withoutCitations).filter((n) => !refDur.has(n));
  if (badDur.length) reasons.push(`ungrounded_duration:${[...new Set(badDur)].slice(0, 3).join(",")}`);

  // Links: official sites or the given pages only.
  const known = new Set(sources.map((s) => normUrl(s.url)));
  for (const u of extraContext.match(URL_RE) ?? []) known.add(normUrl(u));
  const badUrls = (body.match(URL_RE) ?? []).filter((u) => !known.has(normUrl(u)) && !isOfficialUrl(u.replace(/[.,;:!?]+$/, "")));
  if (badUrls.length) reasons.push("unofficial_link");

  // Named offices: the city must be in the pages or the WHERE line (Latin-script answers).
  if (lang === "en" || lang === "fr") {
    const refWords = new Set(fold(ref).split(/[^\p{L}]+/u));
    for (const re of OFFICE_RE) {
      for (const m of body.matchAll(re)) {
        const city = fold(m[1]).replace(/['’]s$/, "");
        const first = city.split(/[ -]/)[0];
        if (first.length > 2 && !refWords.has(first)) {
          reasons.push(`unknown_office:${m[1]}`);
          break;
        }
      }
    }
  }
  return { ok: reasons.length === 0, reasons };
}

/** A text translation: right language, nothing dropped, every number kept. */
export function checkTranslation(source: string, output: string, lang: Locale): CheckResult {
  const reasons: string[] = [];
  const out = output.trim();
  if (out.length < Math.min(40, Math.max(1, source.trim().length / 4))) return { ok: false, reasons: ["too_short"] };
  const lp = languageProblem(out, lang);
  if (lp) reasons.push(lp);
  const outAll = refNumbers(out);
  const missing = numberTokens(source).filter((d) => !outAll.has(d));
  // A summary may leave out minor numbers; a few gaps are allowed, inventing numbers is not.
  if (missing.length > Math.max(2, numberTokens(source).length / 3)) reasons.push("numbers_dropped");
  const srcAll = refNumbers(source);
  const invented = numberTokens(out).filter((d) => !srcAll.has(d));
  if (invented.length) reasons.push(`invented_number:${[...new Set(invented)].slice(0, 3).join(",")}`);
  return { ok: reasons.length === 0, reasons };
}
