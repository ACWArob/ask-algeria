import { htmlLang, LOCALES, type Locale } from "@/lib/i18n";

/**
 * One URL per language for search engines: `?lang=xx` picks the page language (proxy.ts passes it on as the
 * x-ask-lang request header and remembers it in the language cookie). Without it, visitors keep their cookie or
 * browser language, so `/page` is the x-default.
 */
export const LANG_HEADER = "x-ask-lang";
export const PATH_HEADER = "x-ask-path";

const withLang = (path: string, locale: Locale) => `${path}?lang=${locale}`;

/** Canonical (the URL itself) and hreflang alternates for a page path. */
export function alternatesFor(path: string, current: Locale | null) {
  const languages: Record<string, string> = {};
  for (const l of LOCALES) languages[htmlLang(l)] = withLang(path, l);
  languages["x-default"] = path;
  return { canonical: current ? withLang(path, current) : path, languages };
}
