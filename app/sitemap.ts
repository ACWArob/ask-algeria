import type { MetadataRoute } from "next";
import { GUIDES } from "@/lib/guides";
import { MISSIONS } from "@/lib/missions";
import { languageAlternates } from "@/lib/seo";
import { isPublic } from "@/lib/site";

export const dynamic = "force-dynamic";

type Entry = MetadataRoute.Sitemap[number];

/** One entry per language address, each carrying the same hreflang set. */
function localized(path: string, rest: Omit<Entry, "url" | "alternates">): Entry[] {
  const languages = languageAlternates(path);
  return Object.values(languages).map((url) => ({ url, ...rest, alternates: { languages } }));
}

/** Main pages, guides and consulate pages. Empty while the site is a private demo. */
export default function sitemap(): MetadataRoute.Sitemap {
  if (!isPublic()) return [];
  const pages = ["/", "/about", "/translate", "/prepare", "/embassies", "/status", "/glossary", "/directory", "/legal"];
  return [
    ...pages.flatMap((p) => localized(p, { changeFrequency: "weekly", priority: p === "/" ? 1 : 0.7 })),
    ...Object.keys(GUIDES).flatMap((slug) => localized(`/services/${slug}`, { changeFrequency: "weekly", priority: 0.8 })),
    ...MISSIONS.filter((m) => m.id).flatMap((m) =>
      localized(`/embassies/${m.id}`, { changeFrequency: "monthly", priority: 0.5, ...(m.checked ? { lastModified: m.checked } : {}) }),
    ),
  ];
}
