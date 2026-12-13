/** QA final re-check H2: Arabic and Darija free-search misses (newborn abroad, consular transfer, customs, apostille). */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { instantSearch } from "@/lib/instant";
import { parseWhere } from "@/lib/where";
import { topicGate } from "@/lib/topic-gate";
import type { Locale } from "@/lib/i18n";

const PARIS = { in: "abroad", country: "France", city: "Paris" };
const OTTAWA = { in: "abroad", country: "Canada", city: "Ottawa" };
const run = (q: string, lang: Locale, where: object) => instantSearch(q, lang, new Headers(), "", parseWhere(where as never));
const quickUrls = (r: ReturnType<typeof run>) => (r.quick?.sources ?? []).map((s) => s.url);

describe("newborn abroad: the civil-status guide, not the adult passport list", () => {
  it.each<[string, Locale]>([
    ["كيف أسجل مولودي الجديد المولود في كندا لدى القنصلية وأستخرج له جواز سفر", "ar"],
    ["ولدي تزاد في كندا كيفاش نسجلو في القنصلية ونخرجلو الباسبور", "dz"],
    ["kifach nsajel wlidi li zad f canada", "dz"],
  ])("%s", (q, lang) => {
    expect(topicGate(q).ok).toBe(true);
    const r = run(q, lang, OTTAWA);
    expect(r.guides.map((g) => g.slug)).toContain("civil-status");
  });
});

describe("consular file transfer in Arabic", () => {
  it.each<[string, Locale]>([
    ["كيف أنقل ملفي القنصلي إلى قنصلية أخرى", "ar"],
    ["تحويل الملف القنصلي عند تغيير مكان الإقامة", "ar"],
    ["kifach nbeddel el dossier ta3i l consulat akhor", "dz"],
  ])("%s", (q, lang) => {
    expect(topicGate(q).ok).toBe(true);
    expect(run(q, lang, PARIS).guides.map((g) => g.slug)).toContain("consular-registration");
  });
});

describe("customs cash limit in Arabic and Darija", () => {
  it.each<[string, Locale]>([
    ["كم مبلغ المال المسموح بإدخاله إلى الجزائر عند السفر", "ar"],
    ["شحال من فلوس نقدر ندخل للدزاير", "dz"],
    ["قداش من أورو نقدر نخرج من الجزائر", "dz"],
  ])("%s", (q, lang) => {
    expect(topicGate(q).ok).toBe(true);
    const r = run(q, lang, PARIS);
    expect(quickUrls(r).some((u) => u.includes("loi_de_finance_2026"))).toBe(true);
  });
});

describe("apostille spelled in Arabic", () => {
  it.each<[string, Locale]>([
    ["الأبوستيل", "ar"],
    ["ما هو الأبوستيل وكيف أحصل عليه", "ar"],
    ["الأبوستيل في الجزائر كيفاش", "dz"],
  ])("%s", (q, lang) => {
    const r = run(q, lang, PARIS);
    expect(r.guides.length + r.pages.length + (r.quick ? 1 : 0), "some result").toBeGreaterThan(0);
  });
});

describe("nearby questions are not rerouted", () => {
  it.each<[string, Locale]>([
    ["ابني عمره سنتان كيف أجدد جواز سفره", "ar"],
    ["كيف أحصل على جواز سفر لابنتي القاصر", "ar"],
  ])("%s keeps the passport guide first", (q, lang) => {
    expect(run(q, lang, OTTAWA).guides[0]?.slug).toBe("passport");
  });
});
