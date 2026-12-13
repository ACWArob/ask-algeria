import type { Locale } from "@/lib/i18n";

// Month names are written out here rather than taken from Intl: the server's and each browser's ICU data differ
// ("Sept" vs "Sep", "déc." vs "déc"), which made React fail to hydrate pages that print a date (#418).
const MONTHS: Record<Locale, string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  fr: ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."],
  // Arabic and Darija use the Algerian month names with Latin digits, as is common in Algeria.
  ar: ["جانفي", "فيفري", "مارس", "أفريل", "ماي", "جوان", "جويلية", "أوت", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
  dz: ["جانفي", "فيفري", "مارس", "أفريل", "ماي", "جوان", "جويلية", "أوت", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
};

/** Short date such as "13 Dec 2026", the same text on the server and in every browser. */
export function formatDate(iso: string, locale: Locale): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(d.getTime()) || d.getUTCMonth() !== month - 1) return iso;
  return `${day} ${MONTHS[locale][month - 1]} ${year}`;
}
