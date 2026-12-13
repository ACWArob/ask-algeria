/** QA r2-26 H3: the guide said the Ministry is silent about people abroad, but its cited page excludes them. */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
vi.mock("server-only", () => ({}));
import { GUIDE } from "@/lib/guides/criminal-record";
const { prepareProcedures } = await import("@/lib/prepare-data");

describe("online criminal record is not offered to people abroad", () => {
  it("the guide says so in all four languages instead of 'does not say'", () => {
    const all = GUIDE.sections.flatMap((s) => s.points);
    for (const lang of ["en", "fr", "ar", "dz"] as const) {
      const text = all.map((p) => p.text[lang]).join(" ");
      expect(text, lang).not.toMatch(/does not say whether|ne précise pas si|ولا يذكر الإعلان|ما يقولش واش/);
    }
    expect(all.map((p) => p.text.en).join(" ")).toMatch(/not open to people wanted by the courts or established abroad/);
  });
  it("the checklist for the online route is for people in Algeria only", () => {
    const proc = prepareProcedures("en").find((p) => p.slug === "criminal-record")!;
    expect(proc.situations.find((s) => s.id === "record-online")!.place).toBe("algeria");
    expect(proc.situations.find((s) => s.id === "record-abroad")!.place).toBe("abroad");
  });
  it("the stored answers that sent people abroad to the portal are withdrawn", () => {
    const withdrawn = JSON.parse(readFileSync("data/faq-withdrawn.json", "utf8")) as Record<string, string>;
    expect(Object.keys(withdrawn)).toEqual(expect.arrayContaining(["v0010", "v0262"]));
  });
});
