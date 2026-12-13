import { describe, expect, it } from "vitest";
import { planWarmup } from "../scripts/warm-cache.mjs";

describe("warm-up planning", () => {
  it("deduplicates by answer language and spelling, and keeps residence-dependent questions out", () => {
    const plan = planWarmup([
      { q: "Comment fonctionne la retraite ?", lang: "fr" },
      { q: "COMMENT FONCTIONNE LA RETRAITE", lang: "fr" },
      { q: "How do I renew my passport?", lang: "en" },
      { q: "Comment renouveler mon passeprot ?", lang: "fr" },
      { q: "Comment consulter mon relevé de carrière ?", lang: "fr" },
      { q: "Où se trouve le consulat de Lyon ?", lang: "fr" },
      { q: "ما هي منحة البطالة؟", lang: "ar" },
    ]);
    expect(plan).toMatchObject({ duplicates: 1, residenceDependent: 3 });
    expect(plan.list.map((item) => item.q)).toEqual([
      "Comment fonctionne la retraite ?", "Comment consulter mon relevé de carrière ?", "ما هي منحة البطالة؟",
    ]);
  });
});
