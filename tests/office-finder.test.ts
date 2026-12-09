import { describe, expect, it } from "vitest";
import { MISSIONS, officeIndex } from "@/lib/missions";
import { localCity } from "@/lib/mission-i18n";
import { findOffice } from "@/lib/office-finder";

/** "Which consulate covers me?" on /embassies. */
const index = officeIndex("en");
const OFFICES = MISSIONS.filter((m) => m.type !== "Permanent Mission");
const cityOf = (q: string) => {
  const f = findOffice(q, index);
  return f.kind === "office" ? MISSIONS.find((m) => m.id === f.id)!.city : f.kind;
};

describe("findOffice", () => {
  it("finds every mission city, typed in English, French or Arabic", () => {
    const wrong: string[] = [];
    for (const m of OFFICES) {
      const french = /Algérie (?:à|au) (.+)$/.exec(m.name_fr)![1];
      // "عمان" is both Oman and Amman once the shadda is dropped, and "Washington" is also a state.
      for (const q of [m.city, french, localCity(m.city, "ar")].filter((x) => x !== "عمّان" && x !== "Washington")) {
        if (cityOf(q) !== m.city) wrong.push(`${q} -> ${cityOf(q)} (want ${m.city})`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("finds the one office of a country, in any language", () => {
    const byCountry = new Map<string, typeof OFFICES>();
    for (const m of OFFICES) byCountry.set(m.country, [...(byCountry.get(m.country) ?? []), m]);
    const wrong: string[] = [];
    for (const [, list] of byCountry) {
      const cities = [...new Set(list.map((m) => m.city))];
      const want = cities.length === 1 ? cities[0] : "city";
      for (const q of [list[0].country, list[0].country_fr, list[0].country_ar]) {
        // A name that is also a city ("تونس") means the city.
        if (cities.some((c) => localCity(c, "ar") === q)) continue;
        if (cityOf(q) !== want) wrong.push(`${q} -> ${cityOf(q)} (want ${want})`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("prefers the city's own office over the country's main one", () => {
    expect(cityOf("I live in Frankfurt")).toBe("Frankfurt");
    expect(cityOf("j'habite à Rome")).toBe("Rome");
    expect(cityOf("ساكن في القاهرة")).toBe("Cairo");
    expect(findOffice("London", index)).toMatchObject({ id: "cglondon" });
  });

  it("keeps the region rules: states, provinces, Algeria, unknown places", () => {
    expect(cityOf("Texas")).toBe("San Francisco");
    expect(cityOf("Washington state")).toBe("San Francisco");
    expect(cityOf("Washington DC")).toBe("Washington, D.C.");
    expect(cityOf("Kingston, Ontario")).toBe("Ottawa");
    expect(cityOf("UK")).toBe("London");
    expect(cityOf("Oran")).toBe("algeria");
    expect(cityOf("وهران")).toBe("algeria");
    expect(cityOf("عمان")).toBe("unknown");
    expect(cityOf("Narnia")).toBe("unknown");
  });
});
