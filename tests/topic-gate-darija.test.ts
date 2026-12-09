import { describe, expect, it } from "vitest";
import { topicGate } from "@/lib/topic-gate";

// Darija / Arabic everyday questions that reached the paid model: cooking, diet, phones, money online.
const OFF = [
  "كيفاش ندير المطلوع",
  "كيفاش نطيب الشوربة",
  "كيفاش ندير طاجين الزيتون",
  "واش نطيب اليوم",
  "kifach ndir lmatlou3",
  "wach ntayeb lyoum",
  "كيفاش نخسر الوزن",
  "كيفاش نربح الدراهم من الانترنت",
  "كيفاش نفرمطي التليفون",
  "kifach nfarmati pc",
];
// Near misses that must still pass: "طيب" also means "good", and a food business is a real procedure.
const ON = [
  "طيب، كيفاش نجدد الباسبور؟",
  "كيفاش نفتح مطعم شوربة ونسجل في السجل التجاري",
  "الطيب بن محمد، كيفاش نخرج شهادة الميلاد",
];

describe("Darija off-topic questions are refused", () => {
  it.each(OFF)("%s", (q) => expect(topicGate(q).ok).toBe(false));
  it.each(ON)("still passes: %s", (q) => expect(topicGate(q).ok).toBe(true));
});
