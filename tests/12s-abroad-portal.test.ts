import { describe, expect, test } from "vitest";
import sourcesJson from "@/data/sources.json";

type SourceEntry = { domain: string; abroad_only?: boolean };

describe("12S abroad-portal regression", () => {
  test("demande12s.interieur.gov.dz is flagged abroad_only", () => {
    const entry = (sourcesJson as SourceEntry[])
      .find((s) => s.domain === "demande12s.interieur.gov.dz");
    expect(entry, "demande12s entry must exist in sources.json").toBeDefined();
    expect(entry?.abroad_only, "demande12s must have abroad_only:true so residents in Algeria are not sent there").toBe(true);
  });

  test("ABROAD_PORTALS derived list contains demande12s", () => {
    const abroadPortals = (sourcesJson as SourceEntry[])
      .filter((x) => x.abroad_only)
      .map((x) => x.domain.replace(/^www\./, "").toLowerCase());
    expect(abroadPortals).toContain("demande12s.interieur.gov.dz");
  });
});
