/** QA r2-37: Arabic first load was 530-637 KB, 331 KB of it fonts. Arabic pages use one Arabic family (IBM Plex Sans Arabic 400 and 600), not Noto Kufi plus a dead 700 face. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const fonts = readFileSync("app/fonts.ts", "utf8");
const css = readFileSync("app/globals.css", "utf8");

describe("Arabic fonts", () => {
  it("does not ship Noto Kufi Arabic (121 KB)", () => {
    expect(fonts).not.toMatch(/noto-kufi/);
    expect(css).not.toMatch(/arabic-display/);
  });
  it("does not declare the Arabic 700 face nothing requests (headings use 600)", () => {
    expect(fonts).not.toMatch(/ibm-plex-sans-arabic-arabic-700/);
    expect(fonts).toMatch(/ibm-plex-sans-arabic-arabic-400/);
    expect(fonts).toMatch(/ibm-plex-sans-arabic-arabic-600/);
  });
});
