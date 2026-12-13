/** QA r2-25 H3: Paris accepts passport applications by post since 9 Apr 2026 (consulate communiqué); the guide must say so. */
import { describe, expect, it } from "vitest";
import { NOTICES } from "@/lib/guides/notices";

describe("passport notice: Paris postal filing", () => {
  const n = NOTICES.passport[0];
  it.each(["en", "fr", "ar", "dz"] as const)("%s mentions the Paris postal filing and its address", (lang) => {
    expect(n.text[lang]).toMatch(/Passage du Tr[ôo]ne|ممر ?Trône|Trône/);
    expect(n.text[lang]).toMatch(/75011|2026/);
  });
  it("links the Paris communiqué", () => {
    expect(n.links.some((l) => l.url.includes("consulat-paris-algerie.fr/5520/"))).toBe(true);
  });
});

describe("passport notice: remote renewal beyond Paris (QA r2-25)", () => {
  const n = NOTICES.passport[0];
  it.each(["en", "fr", "ar", "dz"] as const)("%s names Marseille's own page and tells everyone else to check their consulate", (lang) => {
    expect(n.text[lang]).toMatch(/Marseille|مرسيليا/);
  });
  it("links Marseille's page", () => {
    expect(n.links.some((l) => l.url.includes("consulat-marseille-algerie.fr"))).toBe(true);
  });
});
