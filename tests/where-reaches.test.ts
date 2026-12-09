import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Where } from "@/lib/where";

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
