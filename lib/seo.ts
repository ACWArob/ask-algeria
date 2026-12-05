/**
 * Search engine data: language URLs (?lang=), canonicals, hreflang, link previews and structured data.
 * The bare URL follows the visitor's cookie or browser (hreflang x-default); ?lang=en|fr|ar are fixed versions.
 * Server and proxy code; the language switcher imports lib/lang-param.ts instead.
 */
import type { Metadata } from "next";
import { getDict, htmlLang, type Locale } from "@/lib/i18n";
import { SITE_URL } from "@/lib/site";

export { LANG_HEADER, withoutLangParam } from "@/lib/lang-param";

/** Languages listed in hreflang. Darija is readable at ?lang=dz but shares the bare page in search. */
export const SEARCH_LANGS = ["en", "fr", "ar"] as const;

const OG_LOCALE: Record<Locale, string> = { en: "en_US", fr: "fr_FR", ar: "ar_DZ", dz: "ar_DZ" };

export function pageUrl(path: string, lang?: Locale): string {
  return `${SITE_URL}${path}${lang ? `?lang=${lang}` : ""}`;
}

export function languageAlternates(path: string): Record<(typeof SEARCH_LANGS)[number] | "x-default", string> {
  return { en: pageUrl(path, "en"), fr: pageUrl(path, "fr"), ar: pageUrl(path, "ar"), "x-default": pageUrl(path) };
}

export function canonicalUrl(path: string, urlLang?: Locale): string {
  return pageUrl(path, (SEARCH_LANGS as readonly string[]).includes(urlLang ?? "") ? urlLang : undefined);
}

/** Cuts a description at a word boundary so search results don't end mid-word. */
export function clip(text: string, max = 160): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max);
  const space = head.lastIndexOf(" ");
  return `${head.slice(0, space > 0 ? space : max - 1).replace(/[\s,.;:،؛]+$/u, "")}…`;
}

export interface PageSeo {
  path: string;
  title: string;
  description: string;
  locale: Locale;
  /** Language fixed by ?lang= in the address, if any. */
  urlLang?: Locale;
  /** The home page: title shown as "Ask Algeria · title". */
  home?: boolean;
}

export function pageMetadata({ path, title, description, locale, urlLang, home }: PageSeo): Metadata {
  const dict = getDict(locale);
  const brand = dict.brand.name;
  const short = clip(description);
  const url = canonicalUrl(path, urlLang);
  // The independence notice goes into link previews too, so a shared link never looks like a government site.
  const preview = [...(home ? [brand] : [title, brand]), dict.strip.independent].join(" · ");
  return {
    title: home ? { absolute: `${brand} · ${title}` } : title,
    description: short,
    alternates: { canonical: url, languages: languageAlternates(path) },
    openGraph: { type: "website", siteName: brand, title: preview, description: short, url, locale: OG_LOCALE[locale] },
    twitter: { card: "summary", title: preview, description: short },
  };
}

/** JSON for a <script type="application/ld+json">; "<" is escaped so no value can close the tag. */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export function siteJsonLd(locale: Locale, urlLang?: Locale) {
  const dict = getDict(locale);
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: dict.brand.name,
    url: canonicalUrl("/", urlLang),
    inLanguage: htmlLang(locale),
    description: `${dict.brand.tagline} ${dict.strip.independent}`,
  };
}

export function breadcrumbJsonLd(trail: [name: string, path: string][], urlLang?: Locale) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: canonicalUrl(path, urlLang) })),
  };
}
