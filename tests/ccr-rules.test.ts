/** QA r2-28: the CCR vehicle rule was "a new vehicle" with none of the conditions (diesel, cm³, value cap, 6 months). */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { GUIDE } from "@/lib/guides/consular-registration";

describe("CCR guide point", () => {
  const point = () => GUIDE.sections.flatMap((s) => s.points).find((p) => p.text.en.startsWith("A certificate of change of residence"))!;
  it("states the verified conditions in every language", () => {
    const p = point();
    expect(p.text.en).toMatch(/under 5 years old/);
    expect(p.text.en).toMatch(/1,800 cm³/);
    expect(p.text.en).toMatch(/diesel is not in the list/);
    expect(p.text.en).toMatch(/10,000,000 DA/);
    expect(p.text.en).toMatch(/within 6 months/);
    expect(p.text.en).toMatch(/Paris consulate \(checked 13 December 2026\)/);
    expect(p.text.fr).toMatch(/moins de 5 ans.*1 800 cm³.*diesel/s);
    expect(p.text.ar).toMatch(/1800/);
    expect(p.text.ar).toMatch(/10,000,000/);
    expect(p.text.dz).toMatch(/1800/);
    expect(p.text.dz).toMatch(/10,000,000/);
  });
  it("no longer says only 'a new vehicle'", () => {
    for (const s of GUIDE.sections) for (const p of s.points) expect(p.text.en).not.toMatch(/duty-free import of household effects and a new vehicle/);
  });
  it("is cited to the consulate page", () => {
    expect(point().cites).toEqual(expect.arrayContaining(["consulat-paris-algerie-fr-les-principales-missions-dun-consulat-certificat-chang"]));
  });
});
