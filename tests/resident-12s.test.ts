/** QA r2-29: someone living in Algeria asking for a birth certificate got the abroad-only 12S page as source #1. */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { instantSearch } from "@/lib/instant";
import { searchChunks } from "@/lib/search";
import { parseWhere } from "@/lib/where";

const ABROAD_ONLY = /12s-au-profit|%D8%B7%D9%84%D8%A8-%D8%B4%D9%87%D8%A7%D8%AF%D8%A9-%D9%85%D9%8A%D9%84%D8%A7%D8%AF-12|demande12s\.interieur\.gov\.dz/;
const urlsOf = (r: ReturnType<typeof instantSearch>) => [...(r.quick?.sources ?? []).map((s) => s.url), ...r.pages.map((p) => p.url)];

describe("a resident of Algeria is never shown the abroad-only 12S pages", () => {
  const QS: [string, "en" | "fr" | "ar" | "dz"][] = [
    ["How do I get a birth certificate?", "en"],
    ["I need a full birth certificate for my passport application", "en"],
    ["extrait de naissance", "fr"],
    ["شهادة ميلاد كاملة لملف جواز السفر", "ar"],
    ["كيفاش نخرج شهادة الميلاد", "dz"],
  ];
  it.each(QS)("Biskra: %s (%s)", (q, lang) => {
    const r = instantSearch(q, lang, new Headers(), "", parseWhere({ in: "dz", wilaya: "Biskra" }));
    for (const u of urlsOf(r)) expect(u).not.toMatch(ABROAD_ONLY);
  });
  it("someone abroad still gets them", () => {
    const r = instantSearch("How do I get a birth certificate 12S?", "en", new Headers(), "", parseWhere({ in: "abroad", country: "France", city: "Lyon" }));
    expect(urlsOf(r).some((u) => ABROAD_ONLY.test(u)) || r.guides.some((g) => g.slug === "birth-12s")).toBe(true);
  });
  it("the search option removes those records", () => {
    const all = searchChunks(["demande de certificat de naissance 12S communauté à l'étranger"], 12, {});
    expect(all.some((h) => ABROAD_ONLY.test(h.url))).toBe(true);
    const some = searchChunks(["demande de certificat de naissance 12S communauté à l'étranger"], 12, { excludeAbroadOnly: true });
    expect(some.some((h) => ABROAD_ONLY.test(h.url))).toBe(false);
  });
});
