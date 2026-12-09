import { describe, expect, it } from "vitest";
import { fmt, getDict, LOCALES } from "@/lib/i18n";
import { EXTRA } from "@/lib/i18n-extra";

/**
 * Counts are filled into one fixed sentence, so a noun after the number is wrong for some values
 * ("1 sites", "5 صفحة"). Counts are written "label: n" (or the number in brackets) instead.
 */
describe("count strings read correctly for any number", () => {
  const neutral = /[:：]\s*1(?!\d)|\(1\)/;

  for (const locale of LOCALES) {
    const d = getDict(locale);
    it(`${locale}: directory, glossary and removed-numbers counts`, () => {
      for (const s of [d.directory.count, d.directory.domainPages, EXTRA[locale].glossary.count]) {
        expect(fmt(s, { n: 1 })).toMatch(neutral);
      }
    });
  }

  for (const locale of LOCALES) {
    it(`${locale}: the archived-copies line keeps the numbers away from any noun`, () => {
      expect(fmt(EXTRA[locale].freshness.archived, { n: 1, total: 14 })).toMatch(/[:：]\s*1\s\S+\s14(?!\d)/);
    });
  }

  for (const locale of ["ar", "dz"] as const) {
    it(`${locale}: the removed-numbers notice does not agree a noun with the number`, () => {
      const d = getDict(locale);
      for (const s of [d.ask.redacted, d.translate.redacted]) expect(fmt(s, { n: 1 })).toMatch(neutral);
    });
  }
});
