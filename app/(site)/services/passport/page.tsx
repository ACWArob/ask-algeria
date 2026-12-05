import type { Metadata } from "next";
import { GuideView } from "@/components/GuideView";
import { PASSPORT_GUIDE } from "@/lib/guides/passport";
import { getLocale } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: PASSPORT_GUIDE.title[locale], description: PASSPORT_GUIDE.lead[locale] };
}

export default async function PassportGuidePage() {
  return <GuideView guide={PASSPORT_GUIDE} />;
}
