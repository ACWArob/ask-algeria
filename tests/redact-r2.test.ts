/** QA r2-36: personal numbers the redaction missed (dates of birth, 12S numbers, 9-digit IDs, phones without 0/+, passports). */
import { describe, expect, it } from "vitest";
import { redact, REMOVED } from "@/lib/redact";

const LEAKS: [string, string][] = [
  ["I was born 14/03/1990 in Oran", "14/03/1990"],
  ["date of birth: 3 March 1985", "1985"],
  ["née le 12 mai 1991 à Alger", "1991"],
  ["تاريخ الميلاد ١٤/٠٣/١٩٩٠", "1990"],
  ["12S N° 150123456789", "150123456789"],
  ["12S: 123456789", "123456789"],
  ["acte de naissance numéro 150123456789", "150123456789"],
  ["carte d'identité numéro 100234567", "100234567"],
  ["الكارطة تاعي نمرو 100234567", "100234567"],
  ["بطاقة التعريف رقم 100234567", "100234567"],
  ["my CNIB number is 100234567", "100234567"],
  ["call me on 213661234567", "213661234567"],
  ["WhatsApp 661234567", "661234567"],
  ["0 661 23 45 67", "661"],
  ["passport A 12345678", "12345678"],
  ["passeport 17AB12345", "12345"],
  ["jawaz 14AB12345", "12345"],
];

describe("redact: QA r2 leaks", () => {
  it.each(LEAKS)("%s", (input, secret) => {
    const r = redact(input);
    expect(r.text, input).not.toContain(secret);
    expect(r.text, input).toContain(REMOVED);
  });
  it("leaves ordinary questions alone", () => {
    for (const q of ["How much is a passport renewal in 2026?", "Quels papiers pour une carte d'identité ?", "my appointment is on 14 December", "كم رسوم جواز السفر؟"]) expect(redact(q).text).toBe(q);
  });
});
