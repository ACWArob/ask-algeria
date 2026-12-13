/**
 * Client-side PII redaction. Runs in the browser before anything is sent.
 * Replaces personal numbers with "[removed]" and reports what kinds were found.
 */

export type RedactionKind = "email" | "phone" | "id-number" | "card" | "passport" | "birthdate";

export interface RedactionResult {
  text: string;
  removed: number;
  kinds: RedactionKind[];
}

export const REMOVED = "[removed]";

// Matching runs on a copy where Arabic-Indic digits are mapped to ASCII
// (same string length), so patterns only need ASCII digits.
const D = "[0-9]";

function normalizeDigits(s: string): string {
  return s.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (c) => {
    const code = c.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}
const SEP = "[\\s.\\-]?";

const PATTERNS: { kind: RedactionKind; re: RegExp }[] = [
  { kind: "email", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  // International Algerian numbers: +213 / 00213, then 8–9 digits
  { kind: "phone", re: new RegExp(`(?:\\+|00)\\s?213${SEP}\\(?0?\\)?${SEP}${D}(?:${SEP}${D}){7,8}(?!${D})`, "g") },
  // Long digit runs (optionally grouped by spaces/dashes) of 20 (RIP/RIB), 18 (NIN), 13–19 (cards).
  { kind: "id-number", re: new RegExp(`(?<!${D})${D}(?:[\\s\\-]?${D}){17,21}(?!${D})`, "g") },
  { kind: "card", re: new RegExp(`(?<!${D})${D}(?:[\\s\\-]?${D}){12,16}(?!${D})`, "g") },
  // Local mobiles 05/06/07 + 8 digits, and landlines 02–04 + 7 digits
  { kind: "phone", re: new RegExp(`(?<!${D})0[5-7](?:${SEP}${D}){8}(?!${D})`, "g") },
  { kind: "phone", re: new RegExp(`(?<!${D})0[2-4](?:${SEP}${D}){7}(?!${D})`, "g") },
  // CCP account: up to 10 digits followed by "clé"/"cle"/"key"/"مفتاح" + 2 digits
  { kind: "id-number", re: new RegExp(`(?<!${D})${D}{6,10}\\s*(?:cl[ée]|key|مفتاح)\\s*:?\\s*${D}{2}(?!${D})`, "gi") },
  // Algerian numbers written without the leading 0 or +: 213 + 9 digits, "0 661 23 45 67", and a bare 9-digit mobile after a phone word
  { kind: "phone", re: new RegExp(`(?<!${D})213[5-7]${D}{8}(?!${D})`, "g") },
  { kind: "phone", re: new RegExp(`(?<!${D})0\\s[5-7]${D}(?:${SEP}${D}){7}(?!${D})`, "g") },
  {
    kind: "phone",
    re: new RegExp(`((?:whats\\s?app|wassap|watsap|viber|tel|t[ée]l[ée]phone|phone|mobile|portable|gsm|هاتف|تليفون|تيليفون|واتساب|رقمي)\\s*(?:n[o°º]?\\.?|number|num[ée]ro|رقم)?\\s*:?\\s*)[5-7]${D}(?:${SEP}${D}){7}(?!${D})`, "gi"),
  },
  // A 12S / civil-status number after its label, and a national ID number after its label (9–12 digits)
  { kind: "id-number", re: new RegExp(`((?:12\\s?s|acte(?: de naissance)?|extrait)\\s*(?:n[o°º]?\\.?|num[ée]ro|number|رقم)\\s*:?\\s*)${D}{8,12}(?!${D})`, "gi") },
  { kind: "id-number", re: new RegExp(`(12\\s?s\\s*:\\s*)${D}{8,12}(?!${D})`, "gi") },
  {
    kind: "id-number",
    re: new RegExp(`((?<![A-Za-z])(?:carte\\s+(?:d['’]identit[ée]|nationale|nationale d['’]identit[ée])|cni|cnibe|cnib|id\\s+card|identity\\s+card|national\\s+id|nin|n\\.?i\\.?n|بطاقة\\s+(?:التعريف(?:\\s+الوطنية)?|الهوية)|(?:ال)?كارط(?:ة|a)?|رقم\\s+التعريف(?:\\s+الوطني)?)(?:\\s+(?:تاعي|تاعو|ta3i|ta3[ei]|ديالي))?\\s*(?:n[o°º]?\\.?|num[ée]ro|number|رقم|نمرو|nmro|nemra)?\\s*(?:(?:is|est|:)\\s*)?:?\\s*)${D}{9,12}(?!${D})`, "gi"),
  },
  // A date of birth after a birth word: 14/03/1990, 14-03-90, 3 March 1985, 12 mai 1991
  {
    kind: "birthdate",
    re: new RegExp(
      `((?<![A-Za-z])(?:born|date\\s+of\\s+birth|dob|n[ée]e?|date\\s+de\\s+naissance|n[ée]e?\\s+le|تاريخ\\s+(?:ال)?(?:ميلاد|ازدياد)|مولود(?:ة)?|مزداد(?:ة)?|ولدت|ازددت|تاريخ\\s+ميلادي)(?![A-Za-z])\\s*(?:(?:is|est|was|on|le|في)(?![A-Za-z])\\s*|:\\s*)*)(?:${D}{1,2}[/.\\-]${D}{1,2}[/.\\-]${D}{2,4}|${D}{1,2}\\s+(?:jan(?:uary|vier)?|feb(?:ruary)?|f[ée]v(?:rier)?|mar(?:ch|s)?|apr(?:il)?|avr(?:il)?|ma[iy]|jun(?:e)?|juin|jul(?:y)?|juil(?:let)?|aug(?:ust)?|ao[uû]t|sep(?:t(?:ember)?)?|oct(?:ober|obre)?|nov(?:ember|embre)?|dec(?:ember)?|d[ée]c(?:embre)?)\\.?\\s+${D}{4})(?!${D})`,
      "gi",
    ),
  },
  // Passport-like codes: 1–2 letters followed by 6–9 digits (e.g. A12345678)
  { kind: "passport", re: /(?<![A-Za-z0-9])[A-Za-z]{1,2}\d{6,9}(?![A-Za-z0-9])/g },
  // 14AB12345 (two digits, two letters, five digits), and a passport keyword followed by "A 12345678"
  { kind: "passport", re: /(?<![A-Za-z0-9])\d{2}[A-Za-z]{2}\d{5}(?![A-Za-z0-9])/g },
  { kind: "passport", re: new RegExp(`((?:passport|passeport|jawaz|باسبور|جواز(?:\\s+السفر)?)\\s*(?:n[o°º]?\\.?|number|numéro|رقم)?\\s*:?\\s*)[A-Za-z]{1,2}\\s${D}{6,9}(?!${D})`, "gi") },
  // Bare 9-digit numbers right after a passport keyword
  {
    kind: "passport",
    re: new RegExp(`((?:passport|passeport|jawaz|باسبور|جواز(?:\\s+السفر)?)\\s*(?:n[o°º]?\\.?|number|numéro|رقم)?\\s*:?\\s*)${D}{8,9}(?!${D})`, "gi"),
  },
];

/**
 * Invisible characters a model can still read: Unicode tag characters (hidden "ASCII smuggling" text),
 * variation selectors used to encode data, zero-width spaces, soft hyphens and direction overrides. Removed from
 * all visitor text first, so a hidden instruction can't ride along with an ordinary question (and its answer be
 * cached for everyone asking it), and an ID number broken up with zero-width spaces is still redacted.
 * Zero-width joiners and non-joiners (U+200C/U+200D) are removed too (2026-12-13): they split an ID number, a phone
 * number or a word like "ignore" without changing what a reader or the model sees. The only cost is that an emoji
 * joined with U+200D shows as separate emoji, and Persian-style half-spaces vanish; neither matters for a question.
 * Emoji presentation (U+FE0F) stays.
 */
const INVISIBLE = /[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}\uFE00-\uFE0E\u200B-\u200D\u2060-\u2064\uFEFF\u202A-\u202E\u2066-\u2069\u00AD]/gu;
export const stripInvisible = (s: string) => s.replace(INVISIBLE, "");

export function redact(raw: string): RedactionResult {
  const input = stripInvisible(raw);
  let text = input;
  let norm = normalizeDigits(input);
  let removed = 0;
  const kinds = new Set<RedactionKind>();
  for (const { kind, re } of PATTERNS) {
    let outText = "";
    let outNorm = "";
    let last = 0;
    re.lastIndex = 0;
    for (const m of norm.matchAll(re)) {
      const full = m[0];
      if (full.includes(REMOVED)) continue;
      const prefix = typeof m[1] === "string" && full.startsWith(m[1]) ? m[1].length : 0;
      const start = (m.index ?? 0) + prefix;
      const end = (m.index ?? 0) + full.length;
      outText += text.slice(last, start) + REMOVED;
      outNorm += norm.slice(last, start) + REMOVED;
      last = end;
      removed++;
      kinds.add(kind);
    }
    text = outText + text.slice(last);
    norm = outNorm + norm.slice(last);
  }
  return { text, removed, kinds: [...kinds] };
}

/** A text starting with = + - @ would run as a formula if a webhook appends it to a spreadsheet: make it plain text. */
export const sheetSafe = (v: unknown) => (typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
