/** Round 2: personal numbers that slipped through redaction (QA r2-area-36), and joiners that hid them. */
import { describe, expect, it } from "vitest";
import { redact, REMOVED } from "@/lib/redact";

const gone = (text: string, secret: RegExp) => {
  const r = redact(text);
  expect(r.removed, text).toBeGreaterThan(0);
  expect(r.text, text).not.toMatch(secret);
};

describe("redact: more personal numbers", () => {
  it("dates of birth that follow a birth keyword (numeric and written months)", () => {
    gone("I was born on 14/03/1990 in Oran, can I renew my passport?", /14\/03\/1990/);
    gone("né le 12 mai 1991 à Lyon, quel acte demander ?", /12 mai 1991/);
    gone("My date of birth is 3 March 1985", /3 March 1985/);
    gone("تاريخ الميلاد ١٤/٠٣/١٩٩٠", /١٤|1990/);
    gone("ولدت في 14-03-1990 في وهران", /14-03-1990/);
  });
  it("a 12S number and a keyword-tagged national ID number", () => {
    gone("12S N° 150123456789 please", /150123456789/);
    gone("12S: 123456789", /123456789/);
    gone("carte d'identité numéro 100234567", /100234567/);
    gone("الكارطة تاعي نمرو 100234567", /100234567/);
    gone("رقم بطاقة التعريف الوطنية 100234567", /100234567/);
  });
  it("phone numbers without a leading 0 or +", () => {
    gone("mon numéro 213661234567", /213661234567/);
    gone("WhatsApp 661234567", /661234567/);
    gone("call 0 661 23 45 67 now", /661 23 45 67/);
  });
  it("zero-width joiners and non-joiners cannot split a number", () => {
    gone("06‌61‍23‌45‍67", /\d{4}/);
    gone("passport A123‍45678", /A123|45678/);
  });
  it("ordinary numbers, fees, dates of deadlines and years stay", () => {
    for (const s of ["The fee is 6 000 DA and the delay 15 days", "deadline 31/12/2026 for the renewal", "Law 14-06 article 3 of 2014", "il y a 3 ans, 12S form A4", "Born abroad? What documents do I need for the 12S?", "tel +213 21 23 45 67".replace(/.*/, "office hours 08:30-16:00")]) {
      const r = redact(s);
      expect(r.text, s).toBe(s);
    }
    expect(redact("born abroad 2 children").removed).toBe(0);
    expect(REMOVED).toBe("[removed]");
  });
});
