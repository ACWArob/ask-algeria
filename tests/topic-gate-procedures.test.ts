import { describe, expect, it } from "vitest";
import { topicGate } from "@/lib/topic-gate";

// Real government procedures that were refused with "I can only help with government services".
const REAL = [
  "je veux voyager avec mon fils sans son père",
  "enfant mineur voyage sans le père",
  "my son wants to travel alone, what paper does he need",
  "my daughter is travelling without her father",
  "ابني سيسافر بدون والده",
  "I want to change my name",
  "changer de nom de famille",
  "تغيير اللقب",
  "adopt a child kafala",
  "كفالة طفل",
  "widow rights",
  "handicap card",
  "carte d'handicapé",
  "تعويض حادث مرور",
  "open an association",
  "how to report corruption",
  "salary not paid by employer",
  "labour inspection",
  "don de sang",
  "nbedel l3onwan",
  "tawkil bach ybi3 dar",
];

describe("real procedures pass the scope gate", () => {
  it.each(REAL)("%s", (q) => {
    expect(topicGate(q)).toEqual({ ok: true });
  });
});
