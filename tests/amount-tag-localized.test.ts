/** QA final re-check: the English tag "[amount: confirm with the office]" showed to French, Arabic and Darija visitors. */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { instantSearch, localizeAmountTag } from "@/lib/instant";
import { parseWhere } from "@/lib/where";

describe("localizeAmountTag", () => {
  it.each([["en", /confirm the amount with the office/], ["fr", /montant à confirmer auprès du bureau/], ["ar", /المبلغ يؤكَّد لدى المكتب/], ["dz", /المبلغ تأكدو عليه عند المكتب/]] as const)("%s", (lang, re) => {
    const out = localizeAmountTag({ a: ["fee: [amount: confirm with the office] each", { b: "x" }] }, lang);
    expect(JSON.stringify(out)).toMatch(re);
    expect(JSON.stringify(out)).not.toContain("[amount:");
  });
  it("search results never carry the English tag in another language", () => {
    for (const lang of ["fr", "ar", "dz"] as const) {
      const r = instantSearch(lang === "fr" ? "combien coûte un passeport à New York" : "كم رسوم جواز السفر في نيويورك", lang, new Headers(), "", parseWhere({ in: "abroad", country: "United States", city: "New York" } as never));
      expect(JSON.stringify(r)).not.toContain("[amount:");
    }
  });
});
