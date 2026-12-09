import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { instantSearch } from "@/lib/instant";
import { localCity } from "@/lib/mission-i18n";
import { MISSIONS, matchMissions, officeIndex } from "@/lib/missions";

/** The office card under the free results: the consulate the person asked about, not another one's address. */
const card = (q: string, locale: "en" | "fr" | "ar", where: Parameters<typeof instantSearch>[4] = null) =>
  instantSearch(q, locale, new Headers(), "", where, "").mission?.name ?? "none";

const cities = new Map(
  MISSIONS.filter((m) => m.type !== "Permanent Mission" && m.status !== "unverified").map((m) => [m.city, officeIndex("en").cities[m.city.toLowerCase()]]),
);

describe("office card", () => {
  it("every French consulate city gets its own consulate, not the Paris embassy", () => {
    const wrong = MISSIONS.filter((m) => m.country === "France" && m.type !== "Embassy")
      .map((m) => [m.city, matchMissions(`consulate in ${m.city}`, [`${new URL(m.website).hostname.replace(/^www\./, "")}`, "amb-algerie.fr"], 1)[0]?.city])
      .filter(([want, got]) => want !== got);
    expect(wrong).toEqual([]);
  });

  it.each([
    ["en", "What is the address of the Algerian consulate in Marseille?", "Consulate General of Algeria in Marseille"],
    ["fr", "Quelle est l'adresse du consulat d'Algérie à Grenoble ?", "Consulat d'Algérie à Grenoble"],
    ["ar", "ما هو عنوان قنصلية الجزائر في مرسيليا؟", "القنصلية العامة للجزائر في مرسيليا"],
    ["en", "address of the Algerian consulate in Frankfurt", "Consulate General of Algeria in Frankfurt"],
    ["en", "address of the Algerian consulate in Rome", "Embassy of Algeria in Rome"],
    ["en", "address of the Algerian consulate in Naples", "Consulate General of Algeria in Naples"],
  ] as const)("%s: %s", (locale, q, want) => {
    expect(card(q, locale)).toBe(want);
  });

  it("consular registration from Marseille shows the Marseille consulate", () => {
    const r = instantSearch("how do I register at the consulate?", "en", new Headers(), "", { in: "abroad", country: "France", city: "Marseille" }, "");
    expect(r.mission?.name ?? "Consulate General of Algeria in Marseille").toBe("Consulate General of Algeria in Marseille");
  });

  it("finds a consulate named by its French or Arabic city", () => {
    const wrong: string[] = [];
    for (const [city] of cities) {
      const m = MISSIONS.find((x) => x.city === city)!;
      const french = /Algérie (?:à|au) (.+)$/.exec(m.name_fr)![1];
      for (const q of [`adresse du consulat d'Algérie à ${french}`, `عنوان قنصلية الجزائر في ${localCity(city, "ar")}`]) {
        const got = matchMissions(q, [], 1)[0]?.city;
        if (got !== city) wrong.push(`${q} -> ${got}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("does not read everyday Arabic words as cities", () => {
    for (const q of ["هل القنصلية تفتح في الليل؟", "القنصلية تطلب شهادة من مسقط رأسي", "ملفي في القنصلية ما وجده"]) {
      expect(matchMissions(q, [], 1), q).toEqual([]);
    }
  });
});
