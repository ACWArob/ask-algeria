/**
 * Language codes and helpers with no dictionaries. Client components import values from here: lib/i18n/index.ts
 * would put all four language files in the browser bundle (pages pass the one dictionary they need as a prop).
 */

export const LOCALES = ["en", "fr", "ar", "dz"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "fr";

export function isLocale(v: unknown): v is Locale {
  return typeof v === "string" && (LOCALES as readonly string[]).includes(v);
}

export function isRtl(locale: Locale): boolean {
  return locale === "ar" || locale === "dz";
}

/** Which language to show: fixed by ?lang= in the address, else the saved choice, else the browser, else French. */
export function pickLocale({ url, cookie, acceptLanguage }: { url?: string | null; cookie?: string; acceptLanguage?: string | null }): Locale {
  if (isLocale(url)) return url;
  if (isLocale(cookie)) return cookie;
  const al = acceptLanguage?.toLowerCase() ?? "";
  if (al.startsWith("ar")) return "ar";
  if (al.startsWith("en")) return "en";
  return DEFAULT_LOCALE;
}

/** BCP-47 tag for the html lang attribute. Darija is "arq" (Algerian Arabic). */
export function htmlLang(locale: Locale): string {
  return locale === "dz" ? "arq" : locale;
}

export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

/** Human name of a language as shown inside a sentence in the UI language. */
export const LANGUAGE_NAMES: Record<Locale, Record<Locale, string>> = {
  en: { en: "English", fr: "French", ar: "Arabic", dz: "Algerian Darija" },
  fr: { en: "anglais", fr: "français", ar: "arabe", dz: "darija algérienne" },
  ar: { en: "الإنجليزية", fr: "الفرنسية", ar: "العربية", dz: "الدارجة الجزائرية" },
  dz: { en: "النڨليزية", fr: "الفرونسية", ar: "العربية", dz: "الدارجة" },
};
