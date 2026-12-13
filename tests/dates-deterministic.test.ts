/** QA r2-21: the server and the browser formatted month names with different ICU data, so React hydration failed (#418) on /directory and /embassies. The output must not depend on Intl. */
import { describe, expect, it, vi } from "vitest";
import { formatDate } from "@/lib/dates";

describe("formatDate", () => {
  it("does not use Intl (same text on the server and in every browser)", () => {
    const spy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(() => { throw new Error("Intl must not be used"); });
    try {
      expect(formatDate("2026-12-13", "en")).toBe("13 Dec 2026");
      expect(formatDate("2026-09-05", "en")).toBe("5 Sep 2026");
      expect(formatDate("2026-12-13", "fr")).toBe("13 déc. 2026");
      expect(formatDate("2026-03-01", "fr")).toBe("1 mars 2026");
      expect(formatDate("2026-12-13", "ar")).toBe("13 ديسمبر 2026");
      expect(formatDate("2026-07-09", "dz")).toBe("9 جويلية 2026");
      expect(formatDate("2026-12-13T08:00:00Z", "en")).toBe("13 Dec 2026");
      expect(formatDate("not a date", "en")).toBe("not a date");
    } finally {
      spy.mockRestore();
    }
  });
});
