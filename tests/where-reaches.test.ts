import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resolveWhere, whereOptions, type Where } from "@/lib/where";
import { officeSentence } from "@/lib/prompts";

vi.mock("server-only", () => ({}));
const { instantSearch } = await import("@/lib/instant");

beforeAll(() => {
  vi.stubEnv("MOCK_LLM", "1");
  vi.stubEnv("ANTHROPIC_API_KEY", "dummy");
  vi.stubEnv("BOTID", "off");
  vi.stubEnv("FAQ_ANSWERS", "off");
});
afterAll(() => vi.unstubAllEnvs());

let n = 0;
/** What the written answer was built for: `place` is the person's office town, `chips` an unwanted "where do you live?". */
async function written(question: string, where: Where | null, lang = "en") {
  const { POST } = await import("@/app/api/ask/route");
  const res = await POST(new Request("http://test/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `10.9.0.${++n}` },
    body: JSON.stringify({ question, lang, where }),
  }));
  return JSON.parse((await res.text()).split("\n")[0]) as { chips?: string[]; place?: string; sources: { domain: string }[] };
}

const dz = (wilaya: string): Where => ({ in: "dz", wilaya });
const at = (country: string, city: string): Where => ({ in: "abroad", country, city });

describe("the saved place reaches free search, 'Your office' and the written answer", () => {
  const abroad: [Where, string][] = [
    [at("France", "Lyon"), "Consulate General of Algeria in Lyon"],
    [at("Canada", "Montreal"), "Consulate General of Algeria in Montreal"],
    [at("United Arab Emirates", "Dubai"), "Consulate General of Algeria in Dubai"],
    [at("Spain", "Barcelona"), "Consulate General of Algeria in Barcelona"],
  ];
  it.each(["Oran", "Alger", "Tamanrasset"])("%s (in Algeria)", async (wilaya) => {
    const r = instantSearch("how do I renew my passport?", "en", undefined, "", dz(wilaya));
    expect(r.office).toMatchObject({ place: wilaya, inAlgeria: true, fromConnection: false });
    const meta = await written("how do I renew my passport?", dz(wilaya));
    expect(meta.place).toBe(wilaya);
    expect(meta.chips).toBeUndefined();
  });
  it.each(abroad)("%j", async (where, office) => {
    const r = instantSearch("how do I renew my passport?", "en", undefined, "", where);
    expect(r.office?.name).toBe(office);
    expect(r.askPlace).toBeUndefined();
    const meta = await written("how do I renew my passport?", where);
    expect(meta.place).toContain((where as { city: string }).city);
    expect(meta.chips).toBeUndefined();
  });
});

describe("a country or city they travel to, or where a relative lives, does not replace the saved place", () => {
  const trips: [string, "en" | "fr" | "ar" | "dz"][] = [
    ["Do I need to renew my passport before travelling to France?", "en"],
    ["Je dois renouveler mon passeport pour aller en France", "fr"],
    ["كيف أجدد جواز سفري قبل السفر إلى فرنسا؟", "ar"],
    ["bghit nrenouveli passport bach nroh l fransa", "dz"],
    ["أحتاج تجديد جواز السفر للسفر إلى فرنسا", "ar"],
    ["I'm travelling to Paris, how do I renew my passport first?", "en"],
    ["my brother lives in France, how do I renew my passport?", "en"],
  ];
  it.each(trips)("Oran resident: %s", async (q, lang) => {
    const r = instantSearch(q, lang, undefined, "", dz("Oran"));
    expect(r.office?.inAlgeria).toBe(true);
    expect(r.askPlace).toBeUndefined();
    const meta = await written(q, dz("Oran"), lang);
    expect(meta.chips).toBeUndefined();
    expect(meta.place).toBe("Oran");
  });

  it("keeps a Lyon resident at Lyon when they ask about a trip to the USA", async () => {
    const q = "can I travel to the USA with my Algerian passport? how do I renew it";
    expect(instantSearch(q, "en", undefined, "", at("France", "Lyon")).office?.name).toMatch(/Lyon/);
    expect((await written(q, at("France", "Lyon"))).place).toBe("Lyon");
  });

  it("with no saved place, a trip abroad asks where they live, not which French city", () => {
    const r = instantSearch("I need to renew my passport to travel to France", "en");
    expect(r.askPlace?.chips).not.toContain("Lyon");
  });

  it("still uses the place when they are there or say it is where they live", () => {
    const oran = dz("Oran");
    expect(instantSearch("I lost my passport while on holiday in Barcelona", "en", undefined, "", oran).office?.name).toMatch(/Barcelona/);
    expect(instantSearch("passport renewal in France", "en", undefined, "", oran).askPlace?.chips).toContain("Lyon");
    expect(instantSearch("my family and I live in Lyon, how do I renew my passport?", "en", undefined, "", oran).office?.name).toMatch(/Lyon/);
    expect(instantSearch("what is the phone number of the consulate in Lyon? I'm going to Lyon", "en", undefined, "", oran).office?.name).toMatch(/Lyon/);
  });
});

describe("the office sentence names the chosen place, in the reader's language", () => {
  it("says the consulate city, not the whole country (live: 'Italy is covered by the Consulate General in Milan')", () => {
    expect(resolveWhere(at("Italy", "Milan"))?.place).toBe("Milan");
    expect(resolveWhere(at("Spain", "Madrid"))?.place).toBe("Madrid");
    expect(resolveWhere(at("Spain", "Barcelona"))?.place).toBe("Barcelona");
    expect(resolveWhere(at("United Arab Emirates", "Abu Dhabi"))?.place).toBe("Abu Dhabi");
    expect(resolveWhere({ in: "abroad", country: "Japan" })?.place).toBe("Japan");
  });

  const choices = whereOptions("en").countries.flatMap((c) => (c.cities.length ? c.cities : [undefined]).map((city) => ({ in: "abroad", country: c.value, ...(city ? { city } : {}) }) as Where));

  it("has no English words left in the Arabic or Darija sentence for any choice", () => {
    const bad = choices.flatMap((w) => (["ar", "dz"] as const).map((lang) => {
      const p = resolveWhere(w)!;
      return officeSentence(lang, p.place, p.post);
    })).filter((s) => /[A-Za-z]/.test(s));
    expect(bad).toEqual([]);
  });

  it("uses French names for French readers, in the answer, 'Your office' and the picker", () => {
    const say = (country: string, city?: string) => {
      const p = resolveWhere({ in: "abroad", country, ...(city ? { city } : {}) })!;
      return officeSentence("fr", p.place, p.post);
    };
    expect(say("Canada", "Montreal")).toBe("Pour Montréal, le poste compétent est : Consulat général d'Algérie à Montréal.");
    expect(say("Canada", "Ottawa")).toBe("Pour Ottawa, le poste compétent est : Ambassade d'Algérie à Ottawa.");
    expect(say("Spain", "Barcelona")).toBe("Pour Barcelone, le poste compétent est : Consulat général d'Algérie à Barcelone.");
    expect(say("United Kingdom")).toBe("Pays de résidence : Royaume-Uni. Le poste compétent est : Consulat général d'Algérie à Londres.");
    const fr = whereOptions("fr").countries;
    expect(fr.find((c) => c.value === "Canada")?.cityLabels.Montreal).toBe("Montréal");
    expect(fr.find((c) => c.value === "Tunisia")?.cityLabels["El Kef"]).toBe("Le Kef");
    expect(instantSearch("renouveler mon passeport", "fr", undefined, "", at("Spain", "Barcelona")).office?.name).toBe("Consulat général d'Algérie à Barcelone");
  });
});
