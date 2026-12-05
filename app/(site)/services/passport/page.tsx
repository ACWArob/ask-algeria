import type { Metadata } from "next";
import { GuideView } from "@/components/GuideView";
import { PASSPORT_GUIDE } from "@/lib/guides/passport";
import { pageMeta } from "@/lib/seo-page";

export async function generateMetadata(): Promise<Metadata> {
  return pageMeta("/services/passport", (l) => ({ title: PASSPORT_GUIDE.title[l], description: PASSPORT_GUIDE.lead[l] }));
}

export default async function PassportGuidePage() {
  return <GuideView guide={PASSPORT_GUIDE} />;
}
