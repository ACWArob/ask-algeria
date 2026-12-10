import type { Metadata } from "next";
import { getDict, type Dict, type Locale } from "@/lib/i18n";
import { getLocale, getUrlLang } from "@/lib/i18n/server";
import { pageMetadata, type PageSeo } from "@/lib/seo";

/** generateMetadata for a page: `text` returns its title and description in the request's language. */
export async function pageMeta(
  path: string,
  text: (locale: Locale, dict: Dict) => Pick<PageSeo, "title" | "description" | "home">,
): Promise<Metadata> {
  const locale = await getLocale();
  return pageMetadata({ path, locale, urlLang: await getUrlLang(), ...text(locale, getDict(locale)) });
}

/** The tab title of a 404. A page that calls notFound() returns this from its own generateMetadata. */
export async function notFoundMeta(): Promise<Metadata> {
  const dict = getDict(await getLocale());
  return { title: { absolute: `${dict.notFound.title} · ${dict.brand.name}` } };
}
