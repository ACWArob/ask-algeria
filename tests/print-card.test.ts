import { readFileSync } from "node:fs";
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

describe("dark theme", () => {
  it("applies on screens only: paper prints dark text on white", () => {
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
    const queries = css.match(/@media[^{]*prefers-color-scheme: dark[^{]*\{/g) ?? [];
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) expect(q).toContain("screen and");
  });
});
