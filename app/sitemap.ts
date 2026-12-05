import type { MetadataRoute } from "next";
import { GUIDES } from "@/lib/guides";
import { MISSIONS } from "@/lib/missions";
import { isPublic, SITE_URL } from "@/lib/site";
import { alternatesFor } from "@/lib/seo";

export const dynamic = "force-dynamic";

/** Main pages, guides and consulate pages. Empty while the site is a private demo. */
export default function sitemap(): MetadataRoute.Sitemap {
  if (!isPublic()) return [];
  const pages = ["/", "/about", "/translate", "/prepare", "/embassies", "/status", "/glossary", "/directory", "/legal"];
  // Each page's language versions (?lang=), so search engines index all four, not just one.
  const entry = (path: string, changeFrequency: "weekly" | "monthly", priority: number) => ({
    url: `${SITE_URL}${path}`,
    changeFrequency,
    priority,
    alternates: {
      languages: Object.fromEntries(Object.entries(alternatesFor(path, null).languages).filter(([k]) => k !== "x-default").map(([k, v]) => [k, `${SITE_URL}${v}`])),
    },
  });
  return [
    ...pages.map((p) => entry(p, "weekly", p === "/" ? 1 : 0.7)),
    ...Object.keys(GUIDES).map((slug) => entry(`/services/${slug}`, "weekly", 0.8)),
    ...MISSIONS.filter((m) => m.id).map((m) => entry(`/embassies/${m.id}`, "monthly", 0.5)),
  ];
}
