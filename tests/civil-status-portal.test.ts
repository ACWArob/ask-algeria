/** QA r2-24: etatcivil.interieur.gov.dz is reported unreachable and the Interior Ministry's own services card points civil-status to dzds.dz. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const DEAD = /etatcivil\.interieur\.gov\.dz/;

describe("civil-status online portal", () => {
  it("no guide, link or portal check points at the unreachable etatcivil host", () => {
    for (const f of ["lib/guides/civil-status.ts", "lib/guides/birth-12s.ts", "lib/portal-status.ts"]) expect(readFileSync(f, "utf8"), f).not.toMatch(DEAD);
  });
  it("the stored answers that sent people there are withdrawn", () => {
    const faq = JSON.parse(readFileSync("data/faq.json", "utf8")) as { id: string; answer: string }[];
    const withdrawn = JSON.parse(readFileSync("data/faq-withdrawn.json", "utf8")) as Record<string, string>;
    const bad = faq.filter((e) => DEAD.test(e.answer) && !(e.id in withdrawn)).map((e) => e.id);
    expect(bad).toEqual([]);
  });
});
