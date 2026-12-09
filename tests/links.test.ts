import { describe, expect, it, vi } from "vitest";
import { corpusById } from "@/lib/corpus";
import { GUIDES } from "@/lib/guides";
import { MISSIONS } from "@/lib/missions";
import { detectPost } from "@/lib/posts";
import { SERVICES } from "@/lib/services";
import { sourceHref, sourceMeta } from "@/lib/source-meta";
import { SOURCES } from "@/lib/sources";

vi.mock("server-only", () => ({}));

/**
 * Offline link check for the guides, the embassies list and the directory. (Whether a government server answers
 * today can't be a test: many only respond from inside Algeria.)
 */
const everyLink = (): [string, string][] => [
  ...MISSIONS.flatMap((m) =>
    [m.website, m.appointment_url, m.source_url, ...(m.alt_websites ?? [])].filter(Boolean).map((u): [string, string] => [`mission ${m.id}`, u]),
  ),
  ...SOURCES.map((s): [string, string] => [`source ${s.domain}`, s.url]),
  ...SERVICES.flatMap((s) => s.portals.map((p): [string, string] => [`service ${s.id}`, p.url])),
  ...Object.entries(GUIDES).flatMap(([slug, g]) => g.portals.map((p): [string, string] => [`guide ${slug}`, p.url])),
];

/** Addresses checked by hand that open a browser warning or nothing, while another address of the site works. */
const BROKEN = [
  // Self-signed certificate; https://consulat-montpellier-algerie.fr/ is fine (checked 2026-12-09).
  /^https?:\/\/www\.consulat-montpellier-algerie\.fr/,
];

describe("links", () => {
  it("are all complete http(s) addresses", () => {
    const bad = everyLink().filter(([, u]) => !/^https?:\/\/[^\s/]+\.[^\s]+$/.test(u) || !URL.canParse(u));
    expect(bad).toEqual([]);
  });

  it("never use an address known to be broken", () => {
    const office = detectPost("I live in Montpellier")!;
    const links = [...everyLink(), ["chat office Montpellier", office.site!] as [string, string]];
    expect(links.filter(([, u]) => BROKEN.some((re) => re.test(u)))).toEqual([]);
  });

  it("every guide citation points to a page we hold, and every point and fee has one", () => {
    const corpus = corpusById();
    const bad: string[] = [];
    for (const [slug, g] of Object.entries(GUIDES)) {
      const rows = [...g.sections.flatMap((s) => s.points.map((p, i) => ({ at: `${slug}/${s.id}#${i}`, cites: p.cites }))), ...g.fees.map((f, i) => ({ at: `${slug}/fees#${i}`, cites: f.cites }))];
      for (const r of rows) {
        if (!r.cites.length) bad.push(`${r.at} has no source`);
        for (const id of r.cites) if (!corpus.has(id)) bad.push(`${r.at} cites missing ${id}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("a guide source whose site is gone opens the archived copy", () => {
    const cited = Object.values(GUIDES).flatMap((g) => [...g.sections.flatMap((x) => x.points), ...g.fees].flatMap((p) => p.cites));
    const links = cited.map((id) => sourceMeta(id)!).map((m) => sourceHref(m.url, m.archivedUrl));
    // casnos.com.dz no longer resolves (checked 2026-12-09); its pages are only in the Internet Archive.
    expect(cited.some((id) => sourceMeta(id)!.domain === "casnos.com.dz")).toBe(true);
    expect(links.filter((u) => new URL(u).hostname.replace(/^www\./, "") === "casnos.com.dz")).toEqual([]);
  });
});
