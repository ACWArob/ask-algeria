import { describe, expect, it } from "vitest";
import { PASSPORT_GUIDE } from "@/lib/guides/passport";
import { GUIDE as CIVIL_GUIDE } from "@/lib/guides/civil-status";
import { GUIDE as CR_GUIDE } from "@/lib/guides/consular-registration";
import { GUIDE as CRIMINAL_GUIDE } from "@/lib/guides/criminal-record";
import { GUIDE as NATIONALITY_GUIDE } from "@/lib/guides/nationality";

describe("Washington passport fees (embwashington.mfa.gov.dz, confirmed Dec 2024)", () => {
  const wash = () => PASSPORT_GUIDE.fees.find((f) => f.office.en === "Embassy in Washington")!;

  it("shows $47/$24 for 28 pages and $70/$35 for 48 pages (not NY's $75/$37.50)", () => {
    expect(wash().items.en).toContain("$47");
    expect(wash().items.en).toContain("$24");
    expect(wash().items.en).toContain("$70");
    expect(wash().items.en).toContain("$35");
    expect(wash().items.en).not.toMatch(/\$75/);
    expect(wash().items.en).not.toMatch(/\$112/);
    expect(wash().items.en).not.toMatch(/\$37\.5/);
    expect(wash().items.en).not.toMatch(/\$56/);
  });

  it("all four languages show 47 (not 75)", () => {
    for (const lang of ["en", "fr", "ar", "dz"] as const) {
      expect(wash().items[lang], lang).toContain("47");
      expect(wash().items[lang], lang).not.toContain("75");
    }
  });

  it("payment mentions 'payable to Embassy of Algeria' (USPS MO detail)", () => {
    expect(wash().payment.en).toContain("Embassy of Algeria");
  });
});

describe("domestic passport fees: no RTL digit reversal in AR/DZ (space-separated thousands)", () => {
  const domestic = () => PASSPORT_GUIDE.fees.find((f) => f.inAlgeria)!;

  it("Arabic uses comma thousands separators (6,000 not '6 000')", () => {
    expect(domestic().items.ar).not.toMatch(/\d [\d]{3}/);
    expect(domestic().items.ar).toContain("6,000");
  });

  it("Darija uses comma thousands separators (6,000 not '6 000')", () => {
    expect(domestic().items.dz).not.toMatch(/\d [\d]{3}/);
    expect(domestic().items.dz).toContain("6,000");
  });
});

describe("Darija civil-status: marriage medical cert is for both spouses, not just the husband", () => {
  const marriagePoint = () =>
    CIVIL_GUIDE.sections
      .flatMap((s) => s.points)
      .find((p) => p.text.dz.includes("الزواج") && p.text.dz.includes("طبية"));

  it("says 'للزوجين في زوج' (not 'للزوج' — single husband)", () => {
    const p = marriagePoint();
    expect(p).toBeTruthy();
    expect(p!.text.dz).toContain("للزوجين في زوج");
    expect(p!.text.dz).not.toMatch(/شهادة طبية للزوج[^ي]/);
  });
});

describe("Darija consular-registration: birth certificates of father and grandfather, not 'two grandfathers'", () => {
  const firstSection = () => CR_GUIDE.sections.find((s) => s.id === "first")!;

  it("SF/NY point dz does not say 'لجدين'", () => {
    const p = firstSection().points.find((pt) => pt.text.en.includes("San Francisco"));
    expect(p).toBeTruthy();
    expect(p!.text.dz).not.toContain("لجدين");
  });

  it("Washington point dz does not say 'لجدين'", () => {
    const p = firstSection().points.find((pt) => pt.text.en.includes("Washington"));
    expect(p).toBeTruthy();
    expect(p!.text.dz).not.toContain("لجدين");
  });
});

describe("Darija criminal record: 'بأحكام ولا بلا أحكام' (not the misleading 'بصح')", () => {
  it("online bulletin description uses correct Darija legal phrasing", () => {
    const online = CRIMINAL_GUIDE.sections.find((s) => s.id === "online")!;
    const p = online.points.find((pt) => pt.text.dz.includes("البولتان نمرو 3"));
    expect(p).toBeTruthy();
    expect(p!.text.dz).toContain("بأحكام ولا بلا أحكام");
    expect(p!.text.dz).not.toContain("بصح ولا بلا أحكام");
  });

  it("'strictly personal' phrase uses 'برك' not 'بصح' (line 128, Pontoise note)", () => {
    const allPoints = CRIMINAL_GUIDE.sections.flatMap((s) => s.points);
    const p = allPoints.find((pt) => pt.text.dz.includes("بونتواز") && pt.text.dz.includes("شخصي"));
    expect(p).toBeTruthy();
    expect(p!.text.dz).toContain("شخصي برك");
    expect(p!.text.dz).not.toContain("شخصي بصح");
  });
});

describe("AR nationality guide: attestation uses إشهاد (not شهادة which is reserved for the court certificate)", () => {
  it("consular attestation note uses إشهاد not شهادة in Arabic", () => {
    const allPoints = NATIONALITY_GUIDE.sections.flatMap((s) => s.points);
    const p = allPoints.find((pt) => pt.text.ar.includes("باريس") && pt.text.ar.includes("إشهاد"));
    expect(p).toBeTruthy();
    expect(p!.text.ar).toContain("إشهادًا بالجنسية");
    expect(p!.text.ar).not.toMatch(/«شهادة الجنسية الجزائرية» للمسجّلين/);
  });
});
