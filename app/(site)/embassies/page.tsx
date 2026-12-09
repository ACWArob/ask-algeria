import type { Metadata } from "next";
import { EmbassiesClient, type CountryGroup, type MissionView } from "@/components/EmbassiesClient";
import { getDict } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { localCity, localHours, localNote, localJurisdiction, localPhone } from "@/lib/mission-i18n";
import { FAX_NOTE, MISSION_TYPES, PUBLIC_NOTE, safeUrl, MISSIONS, foldText, missionCountry, missionName, officeIndex, parsePhone } from "@/lib/missions";
import { pageMeta } from "@/lib/seo-page";

export async function generateMetadata(): Promise<Metadata> {
  return pageMeta("/embassies", (_, d) => ({ title: d.embassies.heading, description: d.seo.embassies }));
}


export default async function EmbassiesPage() {
  const locale = await getLocale();
  const dict = getDict(locale);
  const sortTag = locale === "ar" || locale === "dz" ? "ar" : locale;

  const views: MissionView[] = MISSIONS.map((m) => {
    const name = missionName(m, locale);
    const country = missionCountry(m, locale);
    const unverified = m.status === "unverified";
    return {
      id: m.id,
      name,
      altName: locale === "ar" || locale === "dz" ? m.name_fr : "",
      country,
      city: localCity(m.city, locale),
      type: m.type,
      unverified,
      website: safeUrl(m.website),
      address: unverified ? "" : m.address,
      phones: unverified ? [] : m.phones.map((p) => parsePhone(localPhone(p, locale))),
      emails: unverified ? [] : m.emails,
      hours: unverified ? "" : localHours(m.hours, locale),
      jurisdiction: unverified ? "" : localJurisdiction(m.jurisdiction, locale),
      appointment: unverified ? "" : safeUrl(m.appointment_url),
      sourceUrl: safeUrl(m.source_url),
      checked: m.source_url ? m.checked : "",
      faxNote: !unverified && m.phones.length > 1 && Boolean(m.note && FAX_NOTE.test(m.note)),
      note: m.note && !FAX_NOTE.test(m.note) && PUBLIC_NOTE.test(m.note) ? localNote(m.note, locale) : "",
      haystack: foldText([m.country, m.country_fr, m.country_ar, m.city, localCity(m.city, "ar"), m.name_en, m.name_fr, name].join(" ")),
    };
  });

  const byCountry = new Map<string, MissionView[]>();
  for (const v of views) {
    if (!byCountry.has(v.country)) byCountry.set(v.country, []);
    byCountry.get(v.country)!.push(v);
  }
  const typeRank = (t: string) => {
    const i = MISSION_TYPES.indexOf(t as (typeof MISSION_TYPES)[number]);
    return i === -1 ? 9 : i;
  };
  const groups: CountryGroup[] = [...byCountry.entries()]
    .map(([country, missions]) => ({
      country,
      missions: missions.sort((a, b) => typeRank(a.type) - typeRank(b.type) || a.city.localeCompare(b.city)),
    }))
    .sort((a, b) => a.country.localeCompare(b.country, sortTag));

  return (
    <div className="pt-10 sm:pt-14">
      <h1 className="display text-4xl font-bold sm:text-5xl">{dict.embassies.heading}</h1>
      <p className="mt-4 max-w-prose text-lg text-muted">{dict.embassies.sub}</p>
      <div className="mt-10">
        <EmbassiesClient dict={dict} locale={locale} groups={groups} offices={officeIndex(locale)} />
      </div>
    </div>
  );
}
