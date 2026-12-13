/** QA r2 free-search regressions (areas 8, 28, 31, 33): customs cash limit, definitive return (CCR), consular file transfer, lost family book, newborn abroad, military exemption card and census abroad. */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { instantSearch } from "@/lib/instant";
import { parseWhere } from "@/lib/where";
import { topicGate } from "@/lib/topic-gate";
import type { Locale } from "@/lib/i18n";

const PARIS = { in: "abroad", country: "France", city: "Paris" };
const ORAN = { in: "dz", wilaya: "Oran" };
const run = (q: string, lang: Locale, where: object) => instantSearch(q, lang, new Headers(), "", parseWhere(where as never));
const quickUrls = (r: ReturnType<typeof run>) => (r.quick?.sources ?? []).map((s) => s.url);
const firstText = (r: ReturnType<typeof run>) => r.quick?.sections?.[0]?.points?.[0]?.text ?? "";

describe("cash and dinars: the customs declaration page answers, in every language", () => {
  const CASH: [string, Locale, object][] = [
    ["how much money can I bring into Algeria?", "en", PARIS],
    ["how much cash can I carry into Algeria", "en", ORAN],
    ["combien d'argent liquide puis-je emporter en Algérie", "fr", PARIS],
    ["limite d'exportation de dinars", "fr", ORAN],
    ["الحد الأقصى لإخراج الدينار", "ar", ORAN],
    ["قداش من دراهم نقدر ندخل للجزائر", "dz", PARIS],
    ["9edeh men flous nqder ndkhel ldzair", "dz", PARIS],
  ];
  it.each(CASH)("%s (%s)", (q, lang, where) => {
    expect(topicGate(q).ok, "not refused").toBe(true);
    const r = run(q, lang, where);
    expect(quickUrls(r).some((u) => u.includes("douane.gov.dz/IMG/pdf/loi_de_finance_2026"))).toBe(true);
    expect(firstText(r)).toMatch(/1 000 euros/);
  });
  it("a payment question is not turned into a customs answer", () => {
    for (const q of ["how do I pay the passport fee in cash at the consulate", "can I pay by money order at the embassy"]) {
      expect(quickUrls(run(q, "en", PARIS)).some((u) => u.includes("loi_de_finance_2026")), q).toBe(false);
    }
  });
});

describe("definitive return (CCR) reaches the consular-registration guide", () => {
  it.each<[string, Locale]>([
    ["je rentre définitivement en Algérie après 10 ans, démarches", "fr"],
    ["العودة النهائية إلى الجزائر ما هي الإجراءات", "ar"],
    ["rani rajee definitif ldzair wesh lazem ndir", "dz"],
    ["Can both spouses use a CCR in their lifetime or only once per couple?", "en"],
  ])("%s", (q, lang) => {
    expect(topicGate(q).ok).toBe(true);
    const r = run(q, lang, PARIS);
    expect(r.guides.map((g) => g.slug)).toContain("consular-registration");
    expect(r.quick?.from).toBe("guide");
  });
});

describe("other launch questions that found nothing", () => {
  it.each<[string, Locale, string]>([
    ["I moved to a different city, so a different consulate: how do I transfer my consular file?", "en", "consular-registration"],
    ["انتقلت إلى مدينة تابعة لقنصلية أخرى، كيف أحول ملفي القنصلي؟", "ar", "consular-registration"],
    ["ضاع مني الدفتر العائلي كيف أستخرج نسخة", "ar", "civil-status"],
    ["how do I register a newborn born abroad", "en", "civil-status"],
  ])("%s → %s guide", (q, lang, slug) => {
    expect(topicGate(q).ok).toBe(true);
    expect(run(q, lang, PARIS).guides.map((g) => g.slug)).toContain(slug);
  });
  it.each<[string, Locale]>([
    ["carte de dispense (carte jaune) duplicata", "fr"],
    ["recensement f lkharaj", "dz"],
  ])("%s → national service guide", (q, lang) => {
    expect(run(q, lang, q.startsWith("carte") ? ORAN : PARIS).guides.map((g) => g.slug)).toContain("national-service");
  });
});

describe("everyday questions that share a word are not routed to these answers", () => {
  it.each<[string, Locale, string]>([
    ["How do I transfer a file from my phone to my laptop?", "en", "consular-registration"],
    ["Quand aura lieu le recensement de la population en 2026 ?", "fr", "national-service"],
    ["Comment faire un changement de résidence à Oran pour ma CNI ?", "fr", "consular-registration"],
    ["L'arbitre a montré une carte jaune, pourquoi ?", "fr", "national-service"],
  ])("%s", (q, lang, slug) => {
    expect(run(q, lang, PARIS).guides.map((g) => g.slug)).not.toContain(slug);
    expect(quickUrls(run(q, lang, PARIS)).some((u) => u.includes("loi_de_finance_2026"))).toBe(false);
  });
});

describe("a fee asked together with the documents keeps its fee (QA r2-31)", () => {
  it("'refaire mon passeport … combien ça coûte et quels papiers' from Lyon shows the Lyon fee", () => {
    const r = run("je veux refaire mon passeport je suis a lyon combien ca coute et quels papiers", "fr", { in: "abroad", country: "France", city: "Lyon" });
    expect(r.quick?.fee?.items).toMatch(/28 pages : 40 € adultes/);
  });
});

describe("neighbouring questions keep their own guide", () => {
  it.each<[string, Locale, string]>([
    ["How do I renew my passport?", "en", "passport"],
    ["How do I register at the consulate?", "en", "consular-registration"],
    ["how do I get a criminal record certificate", "en", "criminal-record"],
    ["How do I get a 12S birth certificate?", "en", "birth-12s"],
  ])("%s", (q, lang, slug) => {
    const g = run(q, lang, PARIS).guides.map((x) => x.slug);
    expect(g[0]).toBe(slug);
    expect(g).not.toContain("national-service");
  });
});

describe("the 'commune or daïra' office line is only for commune services (QA r2-32)", () => {
  it.each<[string, Locale, boolean]>([
    ["كيف أسجل في الجامعة بعد الباكالوريا؟", "ar", false],
    ["الخدمه الوطنيه للطلبه تاجيل", "ar", false],
    ["comment s'inscrire à la CNAS", "fr", false],
    ["How do I get a birth certificate?", "en", true],
    ["How do I renew my passport?", "en", true],
  ])("%s", (q, lang, shows) => {
    expect(Boolean(run(q, lang, ORAN).office)).toBe(shows);
  });
});

describe("student deferment (sursis) in Arabic spelling variants reaches the national-service guide (QA r2-32)", () => {
  it.each(["الخدمه الوطنيه للطلبه تاجيل", "الخدمة الوطنية للطلبة تأجيل", "تأجيل الخدمة الوطنية للطالب"])("%s", (q) => {
    expect(run(q, "ar", ORAN).guides.map((g) => g.slug)).toContain("national-service");
  });
});

describe("apostille, legalisation and T@SDIK questions find the Ministry of Foreign Affairs pages (QA r2-26)", () => {
  it.each<[string, Locale]>([
    ["apostille for Algerian documents used abroad", "en"],
    ["Comment légaliser un document algérien pour l'étranger ?", "fr"],
    ["Qu'est-ce que T@SDIK ?", "fr"],
    ["how do I get an apostille in Algeria", "en"],
  ])("%s", (q, lang) => {
    expect(topicGate(q).ok).toBe(true);
    const r = run(q, lang, PARIS);
    const urls = [...quickUrls(r), ...r.pages.map((p) => p.url)];
    expect(urls.some((u) => /mfa\.gov\.dz\/(?:en\/news-and-press-releases\/the-ministry-of-foreign-affairs-specifies|services-for-algerians\/(?:service-tsdik|legalisation-of-documents-1))/.test(u)), urls.join(" ")).toBe(true);
  });
});
