import { describe, expect, it } from "vitest";
import { localHours } from "@/lib/mission-i18n";
import { MISSIONS } from "@/lib/missions";

const findHours = (id: string) => MISSIONS.find((m) => m.id === id)!.hours;

/** Opening hours as the mission's own page gave them on 2026-12-09. */
const OFFICIAL: Record<string, string[]> = {
  // cglondon.mfa.gov.dz/consular-services/opening-hours
  cglondon: ["09:00-15:00", "09:00-13:00"],
  // embcairo.mfa.gov.dz/contact
  embcairo: ["09:00-17:00", "09:00-16:00", "09:00-13:00", "15:00-17:00"],
  // algerianembassy.dk/contact
  embcopenhagen: ["09:30 - 15:30"],
  // consulatalgeriemontreal.com/v1.0/contact.php
  cgmontreal: ["08:30 - 15:30", "08:00 - 15:30"],
};

describe("consulate opening hours", () => {
  it.each(Object.entries(OFFICIAL))("%s matches its official page in every language", (id, ranges) => {
    for (const locale of ["en", "fr", "ar", "dz"] as const) {
      const shown = localHours(findHours(id), locale);
      const times = [...new Set(shown.match(/\d{1,2}:\d{2}\s?(?:-|to|à|حتى|إلى)\s?\d{1,2}:\d{2}/g)?.map((t) => t.replace(/\s?(?:to|à|حتى|إلى)\s?/, "-").replace(/\s?-\s?/, "-")))].sort();
      expect(times, `${id} ${locale}: ${shown}`).toEqual(ranges.map((r) => r.replace(/\s/g, "")).sort());
    }
  });

  it("never show our research notes to visitors", () => {
    expect(MISSIONS.filter((m) => /https?:|www\.|\.org|\.gov|\(20\d\d-/.test(m.hours)).map((m) => m.id)).toEqual([]);
  });

  it("Montreal cites the page that lists its hours", () => {
    expect(MISSIONS.find((m) => m.id === "cgmontreal")!.source_url).toBe("https://www.consulatalgeriemontreal.com/v1.0/contact.php");
  });
});
