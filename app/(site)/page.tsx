import type { Metadata } from "next";
import { HomeClient } from "@/components/HomeClient";
import { JsonLd } from "@/components/JsonLd";
import { getDict } from "@/lib/i18n";
import { getLocale, getUrlLang } from "@/lib/i18n/server";
import { siteJsonLd } from "@/lib/seo";
import { pageMeta } from "@/lib/seo-page";
import { SERVICES } from "@/lib/services";
import { whereOptions } from "@/lib/where";
import stats from "@/data/corpus-stats.json";

const NUMBER_LOCALE = { en: "en-US", fr: "fr-FR", ar: "ar-DZ", dz: "ar-DZ" } as const;

export async function generateMetadata(): Promise<Metadata> {
  return pageMeta("/", (_, d) => ({ title: d.seo.homeTitle, description: d.seo.home, home: true }));
}

export default async function AskPage() {
  const locale = await getLocale();
  const dict = getDict(locale);
  // Formatted here so the server and the browser show the same digits.
  const nf = new Intl.NumberFormat(NUMBER_LOCALE[locale]);
  const coverage = { pages: nf.format(stats.pages), sites: nf.format(stats.sites) };
  return (
    <>
      <JsonLd data={siteJsonLd(locale, await getUrlLang())} />
      <HomeClient key={locale} dict={dict} locale={locale} services={SERVICES} places={whereOptions(locale)} coverage={coverage} />
    </>
  );
}
