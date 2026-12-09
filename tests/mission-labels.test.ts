import { describe, expect, it, vi } from "vitest";
import { MISSIONS, parsePhone } from "@/lib/missions";
import { localJurisdiction, localPhone, localPhoneLabel } from "@/lib/mission-i18n";

vi.mock("server-only", () => ({}));
const { instantSearch } = await import("@/lib/instant");

/** Consulate pages showed "Tel:", "Fax:" and the area covered in English to French and Arabic readers. */
const labels = [...new Set(MISSIONS.flatMap((m) => m.phones.map((p) => parsePhone(p).label)).filter((l): l is string => Boolean(l)))];
const areas = [...new Set(MISSIONS.map((m) => m.jurisdiction).filter(Boolean))];
const arabic = /[؀-ۿ]/;

describe("consulate phone labels and areas covered", () => {
  it("translates every phone label", () => {
    for (const l of labels) {
      expect(localPhoneLabel(l, "ar"), l).toMatch(arabic);
      expect(localPhoneLabel(l, "dz"), l).toMatch(arabic);
      if (l !== "Fax" && l !== "Numéro vert") expect(localPhoneLabel(l, "fr"), l).not.toBe(l);
    }
    expect(localPhoneLabel("Tel", "en")).toBe("Tel");
  });

  it("translates every area covered", () => {
    for (const a of areas) {
      expect(localJurisdiction(a, "ar"), a).toMatch(arabic);
      expect(localJurisdiction(a, "dz"), a).toMatch(arabic);
      expect(localJurisdiction(a, "en"), a).toBe(a);
    }
    expect(areas.filter((a) => localJurisdiction(a, "fr") === a && !/\(\d{2}\)/.test(a))).toEqual([]);
  });

  it("keeps the number untouched", () => {
    expect(localPhone("Tel: +33 4 72 00 00 00", "ar")).toBe("الهاتف: +33 4 72 00 00 00");
    expect(localPhone("+33 4 72 00 00 00", "ar")).toBe("+33 4 72 00 00 00");
  });

  it("the consulate card in the chat uses the reader's language", () => {
    const r = instantSearch("رقم هاتف القنصلية", "ar", new Headers(), "", { in: "abroad", country: "France", city: "Lyon" });
    expect(r.mission?.phones.length).toBeGreaterThan(0);
    expect(r.mission!.phones.join(" ")).not.toMatch(/\b(Tel|Fax)\b/);
    expect(r.mission!.name).toMatch(arabic);
  });
});
