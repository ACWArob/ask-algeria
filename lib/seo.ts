/**
 * Search engine data: language URLs (?lang=), canonicals, hreflang, link previews and structured data.
 * `?lang=xx` picks the page language (proxy.ts passes it on as a request header and remembers it in the language
 * cookie). The bare URL follows the visitor's cookie or browser (hreflang x-default).
 * Server and proxy code; the language switcher imports lib/lang-param.ts instead.
 */
import type { Metadata } from "next";
import { getDict, htmlLang, type Locale } from "@/lib/i18n";
import { SITE_URL } from "@/lib/site";

export { LANG_HEADER, withoutLangParam } from "@/lib/lang-param";

/** Languages listed in hreflang. Darija is readable at ?lang=dz, but hreflang takes ISO 639-1 codes and it has none. */
export const SEARCH_LANGS = ["en", "fr", "ar"] as const;

const SHARE_IMAGE = { url: `${SITE_URL}/social-preview.png`, width: 1200, height: 630, alt: "Ask Algeria" };

const OG_LOCALE: Record<Locale, string> = { en: "en_US", fr: "fr_FR", ar: "ar_DZ", dz: "ar_DZ" };

const withLang = (path: string, locale: Locale) => `${path}?lang=${locale}`;

/** Canonical (the URL itself) and hreflang alternates for a page path. */
export function alternatesFor(path: string, current: Locale | null) {
  const languages: Record<string, string> = Object.fromEntries(SEARCH_LANGS.map((l) => [l, withLang(path, l)]));
  languages["x-default"] = path;
  return { canonical: current ? withLang(path, current) : path, languages };
}

/** The same hreflang set as full addresses (sitemap). */
export function languageAlternates(path: string): Record<string, string> {
  return Object.fromEntries(Object.entries(alternatesFor(path, null).languages).map(([k, v]) => [k, `${SITE_URL}${v}`]));
}

export function canonicalUrl(path: string, urlLang?: Locale): string {
  return `${SITE_URL}${alternatesFor(path, urlLang ?? null).canonical}`;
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
    alternates: alternatesFor(path, urlLang ?? null),
    openGraph: { type: "website", siteName: brand, title: preview, description: short, url, locale: OG_LOCALE[locale], images: [SHARE_IMAGE] },
    twitter: { card: "summary_large_image", title: preview, description: short, images: [SHARE_IMAGE] },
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
