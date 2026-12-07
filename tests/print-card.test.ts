import { describe, expect, it } from "vitest";
import { printOnlyCss } from "@/lib/print-card";

describe("print-one-card CSS", () => {
  const css = printOnlyCss("exemption-card");

  it("takes the rest of the page out of the layout instead of hiding it (hidden content still adds blank pages)", () => {
    expect(css).not.toMatch(/visibility\s*:/);
    expect(css).toContain('html[data-print-only="exemption-card"] body *:not(#exemption-card):not(#exemption-card *):not(:has(#exemption-card))');
    expect(css).toMatch(/display:\s*none\s*!important/);
  });

  it("only applies while printing and only for that card", () => {
    expect(css.trim().startsWith("@media print")).toBe(true);
    expect(css.match(/html\[data-print-only="exemption-card"\]/g)?.length).toBeGreaterThanOrEqual(3);
    expect(printOnlyCss("other")).not.toContain("exemption-card");
  });
});
