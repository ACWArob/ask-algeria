import { describe, expect, it } from "vitest";
import { searchMatches } from "@/lib/fold";
import { MISSIONS } from "@/lib/missions";
import { SOURCES } from "@/lib/sources";

/** The search boxes of /embassies and /directory. */
const missions = (q: string) =>
  MISSIONS.filter((m) => searchMatches([m.country, m.country_fr, m.country_ar, m.city, m.name_en, m.name_fr].join(" "), q)).map((m) => m.id);
const sources = (q: string) => SOURCES.filter((s) => searchMatches(`${s.name_ar} ${s.name_fr} ${s.domain}`, q)).length;

describe("list search", () => {
  it("ignores punctuation and hyphens in city names", () => {
    expect(missions("Washington DC")).toContain("embwashington");
    expect(missions("Saint Etienne")).toContain("csaintetienne");
    expect(missions("ndjamena")).toContain("embndjamena");
    expect(missions("sanaa")).toContain("embsanaa");
  });

  it("finds Arabic names typed without hamza or taa marbuta dots", () => {
    for (const [typed, written] of [["وزاره", "وزارة"], ["الاجراء", "الأجراء"], ["الداخليه", "الداخلية"]]) {
      expect(sources(typed), typed).toBeGreaterThan(0);
      expect(sources(typed)).toBe(sources(written));
    }
  });

  it("keeps Germany in Arabic apart from Romania", () => {
    for (const typed of ["ألمانيا", "المانيا"]) {
      expect(missions(typed)).toContain("embberlin");
      expect(missions(typed)).not.toContain("embbucharest");
    }
  });

  it("matches everything for an empty box and nothing for nonsense", () => {
    expect(missions("  ")).toHaveLength(MISSIONS.length);
    expect(missions("narnia")).toEqual([]);
  });
});

describe("French mission names", () => {
  it('contract "à Le" to "au"', () => {
    expect(MISSIONS.filter((m) => / à Le /.test(m.name_fr)).map((m) => m.name_fr)).toEqual([]);
  });
});
