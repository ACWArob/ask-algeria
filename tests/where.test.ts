import { describe, expect, it, vi } from "vitest";
import { parseWhere, resolveWhere, whereOptions } from "@/lib/where";
import { WILAYAS } from "@/lib/posts";

vi.mock("server-only", () => ({}));
const { instantSearch } = await import("@/lib/instant");

describe("where do you live", () => {
  it("lists all 69 wilayas and every country with an Algerian office", () => {
    expect(WILAYAS).toHaveLength(69);
    const ar = whereOptions("ar");
    expect(ar.wilayas.find((w) => w.value === "Oran")?.label).toBe("وهران");
    expect(ar.countries.find((c) => c.value === "France")?.cities).toContain("Lyon");
    // Values stay the official names (they are sent to the server); labels are in the reader's script.
    expect(ar.countries.find((c) => c.value === "France")?.cityLabels.Lyon).toBe("ليون");
    expect(whereOptions("fr").countries.find((c) => c.value === "France")?.cityLabels.Lyon).toBe("Lyon");
    expect(whereOptions("en").countries.find((c) => c.value === "Japan")?.cities).toEqual([]);
  });

  it("rejects values that aren't in our lists", () => {
    expect(parseWhere({ in: "dz", wilaya: "Narnia" })).toBeNull();
    expect(parseWhere({ in: "abroad", country: "France", city: "Atlantis" })).toEqual({ in: "abroad", country: "France" });
    expect(parseWhere("France")).toBeNull();
  });

  it("maps a choice to the right office, and never guesses one in a country with several", () => {
    expect(resolveWhere({ in: "dz", wilaya: "Mascara" })?.inAlgeria).toBe(true);
    expect(resolveWhere({ in: "abroad", country: "France", city: "Lyon" })?.post).toMatch(/Lyon/);
    expect(resolveWhere({ in: "abroad", country: "Japan" })?.post).toMatch(/Tokyo/);
    expect(resolveWhere({ in: "abroad", country: "France" })).toBeNull();
    expect(resolveWhere({ in: "abroad", country: "Germany", city: "Frankfurt" })?.post).toMatch(/Frankfurt/);
    expect(resolveWhere({ in: "abroad", country: "United Arab Emirates", city: "Dubai" })?.post).toMatch(/Dubai/);
    expect(resolveWhere({ in: "abroad", country: "Italy", city: "Rome" })?.post).toMatch(/Rome/);
  });

  it("narrows the free search, but a place named in the question still wins", () => {
    const oran = instantSearch("how do I renew my passport?", "en", undefined, "", { in: "dz", wilaya: "Oran" });
    expect(oran.office?.inAlgeria).toBe(true);
    expect(oran.askPlace).toBeUndefined();
    expect(oran.pages.some((p) => /mfa\.gov\.dz|consulat/.test(p.domain))).toBe(false);
    const named = instantSearch("I live in Lyon, how do I renew my passport?", "en", undefined, "", { in: "dz", wilaya: "Oran" });
    expect(named.office?.name).toMatch(/Lyon/);
    const france = instantSearch("passport renewal in France", "en", undefined, "", { in: "dz", wilaya: "Alger" });
    expect(france.office).toBeUndefined();
    expect(france.askPlace?.chips).toContain("Lyon");
  });
});

describe("a place in Algeria they visit, or where a relative lives, is not where they are", () => {
  it("reads the person's own city", async () => {
    const { detectPost } = await import("@/lib/posts");
    expect(detectPost("My mother lives in Algiers and wants to visit me in California. Can the Algerian consulate in San Francisco issue her a US visa?")?.inAlgeria).toBeFalsy();
    expect(detectPost("Je suis français et je veux visiter Alger. Quels documents faut-il pour un visa touristique à Nantes ?")?.post).toMatch(/Nantes/);
    expect(detectPost("I live in Oran, how do I renew my ID card?")?.inAlgeria).toBe(true);
  });
});

describe("relative/visit patterns need whole words", () => {
  it("still reads a person living in Algeria", async () => {
    const { detectPost } = await import("@/lib/posts");
    expect(detectPost("for some reason I live in Oran, how do I renew my ID card?")?.inAlgeria).toBe(true);
    expect(detectPost("the person I'm helping is in Algiers")?.inAlgeria).toBe(true);
  });
});

describe("cities with a mission but not in the place tables", () => {
  it("are read after a locative", async () => {
    const { missionPostFromText } = await import("@/lib/missions");
    expect(missionPostFromText("I lost my passport while on holiday in Barcelona, what do I do")?.post).toMatch(/Barcelona/);
    expect(missionPostFromText("Barcelona football club")).toBeNull();
  });
});

describe("French names of mission cities", () => {
  it("Londres is London", async () => {
    const { missionPostFromText } = await import("@/lib/missions");
    expect(missionPostFromText("Je vis à Londres et j'épouse un Britannique")?.post).toBe("Consulate General of Algeria in London");
    expect(missionPostFromText("Rani f Londres w bghit n3mel procuration")?.post).toMatch(/London/);
  });
});
