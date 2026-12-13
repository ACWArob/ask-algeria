/**
 * Launch BLOCKER (QA r2): written answers quoted passport fees and legalisation rules from stale corpus records and FAQ
 * answers. Pages whose amounts the official sources disagree on carry no amount; verified pages carry the new ones.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { PASSPORT_GUIDE } from "@/lib/guides/passport";
import { NOTICES } from "@/lib/guides/notices";

vi.mock("server-only", () => ({}));

const corpus = new Map((JSON.parse(readFileSync("data/corpus.json", "utf8")) as { id: string; text: string; fetched: string; url: string }[]).map((r) => [r.id, r]));
const faq = JSON.parse(readFileSync("data/faq.json", "utf8")) as { id: string; q: string; answer: string; answerLang: string; topic: string; office: string | null }[];
const withdrawn = JSON.parse(readFileSync("data/faq-withdrawn.json", "utf8")) as Record<string, string>;
const MONEY = /(?:\d\s?(?:€|euros?|\$|£|CAD|\$\s?CA)|(?:€|\$|£)\s?\d)/i;
const text = (id: string) => corpus.get(id)?.text ?? "";

describe("corpus: amounts the official pages disagree on are not quoted", () => {
  it.each([
    "cgny-passport", "cgny-fees", "cgny-emergency-passport", "cgsf-passports", "cgsf-emergency-passport",
    "passport-cgmilan-first-issue", "cgmilan.mfa.gov.dz-passport-renewal", "cgmilan.mfa.gov.dz-emergency-passport",
    "cgparis-mfa-gov-dz-fr-consular-services-passport-renewal", "cglyon-mfa-gov-dz-fr-consular-services-passport-renewal",
    "cpontoise-mfa-gov-dz-fr-consular-services-passport-renewal", "cpontoise-mfa-gov-dz-fr-consular-services-passport-first-issuance",
    "cgbrussels-mfa-gov-dz-fr-consular-services-passport-renewal", "cgbrussels-mfa-gov-dz-fr-consular-services-passport-first-issuance",
    "consulat-nantes-algerie-fr-les-principales-missions-dun-consulat-passeport", "consulat-strasbourg-algerie-fr-les-principales-missions-dun-consulat-passeport",
    "consulat-bordeaux-algerie-fr-les-principales-missions-dun-consulat-passeport", "www-embassyalgeria-ca-passeport",
  ])("%s has no price", (id) => {
    expect(corpus.has(id), id).toBe(true);
    expect(text(id)).not.toMatch(MONEY);
  });
});

describe("corpus: verified pages carry the current amounts", () => {
  it("Washington: $47/$24/$70/$35 and no $75", () => {
    for (const id of ["passport-embwashington-biometric-passport", "embwashington.mfa.gov.dz-biometric-passport-underscore"]) {
      expect(text(id), id).not.toMatch(/\$\s?75\b|112[.,]50|37[.,]50|56[.,]25/);
    }
    expect(text("embwashington.mfa.gov.dz-biometric-passport-underscore")).toMatch(/\$\s?47[\s\S]*\$\s?70/);
  });
  it("New York: the 21 Nov 2026 notice has the new amounts; its older pages carry none", () => {
    expect(text("cgny-new-passport-stamp-duty-rates-2026")).toMatch(/\$47[\s\S]*\$24[\s\S]*\$70[\s\S]*\$35/);
    expect(text("cgny-new-passport-stamp-duty-rates-2026")).not.toMatch(/\$75|112\.50/);
  });
  it.each(["paris", "lyon", "lille", "marseille", "toulouse", "metz", "bobigny"])("%s: 28 pages 40 €, 48 pages 60 €, fetched 13 Dec 2026", (city) => {
    const r = corpus.get(`consulat-${city}-algerie-fr-les-principales-missions-dun-consulat-passeport`);
    expect(r, city).toBeTruthy();
    expect(r!.text).toMatch(/40\)?\s?(?:€|euros?)/);
    if (city !== "bobigny") expect(r!.text).toMatch(/60\)?\s?(?:€|euros?)/); // Lille writes "Soixante ( 60) €"
    if (city !== "metz") expect(r!.fetched).toBe("2026-12-13");
  });
});

describe("the passport guide fee table", () => {
  const rows = PASSPORT_GUIDE.fees;
  it("no row quotes a superseded amount", () => {
    for (const lang of ["en", "fr", "ar", "dz"] as const) {
      const all = rows.map((r) => r.items[lang]).join(" ");
      expect(all, lang).not.toMatch(/\$\s?75\b|112[.,]50|37[.,]50|56[.,]25/);
    }
  });
  it("New York quotes the dated notice, the consulates with disagreeing pages quote nothing", () => {
    const ny = rows.find((r) => r.office.en.includes("New York"))!;
    expect(ny.items.en).toContain("$47");
    expect(ny.items.en).toContain("21 November 2026");
    const other = rows.find((r) => r.office.en.startsWith("Other consulates in France"))!;
    expect(other.items.en).not.toMatch(/\d\s?€|€\s?\d/);
    const milan = rows.find((r) => r.office.en.includes("Milan"))!;
    expect(milan.items.en).not.toMatch(/\d\s?€|€\s?\d/);
  });
  it("every cited record exists", () => {
    for (const r of rows) for (const id of r.cites) expect(corpus.has(id), id).toBe(true);
  });
});

describe("FAQ: withdrawn answers are never served", () => {
  it("every withdrawn id exists in the file and has a reason", () => {
    for (const [id, why] of Object.entries(withdrawn)) {
      expect(faq.some((e) => e.id === id), id).toBe(true);
      expect(why.length).toBeGreaterThan(20);
    }
  });
  it("the loader hides them from matching", async () => {
    const { matchFaq } = await import("@/lib/faq");
    for (const id of Object.keys(withdrawn)) {
      const e = faq.find((x) => x.id === id)!;
      const hits = matchFaq([e.q], { topics: [e.topic], place: e.office ? e.office.split(",")[0] : null });
      expect(hits.map((h) => h.id), id).not.toContain(id);
    }
  });
  it("no remaining passport answer quotes the superseded New York, Paris or Milan amounts", () => {
    for (const e of faq) {
      if (e.id in withdrawn || e.topic !== "passport") continue;
      expect(e.answer, e.id).not.toMatch(/\$\s?75\b|112[.,]50|37[.,]50|56[.,]25/);
    }
  });
});

describe("cache invalidation", () => {
  it("the prebuilt index matches the corpus on disk, so the answer-cache key changed and old cached answers cannot be served", async () => {
    const { contentHash } = await import("@/lib/content-hash.mjs");
    const head = readFileSync("data/index.json", "utf8").slice(0, 256);
    expect(/"content":"([^"]+)"/.exec(head)?.[1]).toBe(contentHash("data"));
  });
});

describe("stored answers never promise a link and show none (QA r2-24)", () => {
  it("no answer has a colon followed straight by a citation number", () => {
    for (const e of faq) expect(e.answer, e.id).not.toMatch(/:[ \t]{1,2}\[\d+\]/);
  });
});

describe("driving licence renewal fee", () => {
  it("no stored answer still says 200 DA (the official pages say 1,000 DA)", () => {
    for (const e of faq) {
      if (e.id in withdrawn || e.topic !== "driving_vehicle") continue;
      expect(e.answer, e.id).not.toMatch(/(?:timbre|stamp)[^.\n]{0,40}\b200\s?DA/i);
    }
  });
});

describe("notices", () => {
  it("every notice is complete in all four languages and links only to https pages", () => {
    for (const list of Object.values(NOTICES)) for (const n of list) {
      for (const lang of ["en", "fr", "ar", "dz"] as const) {
        expect(n.title[lang].length).toBeGreaterThan(10);
        expect(n.text[lang].length).toBeGreaterThan(200);
        for (const l of n.links) expect(l.label[lang].length).toBeGreaterThan(5);
      }
      for (const l of n.links) expect(l.url).toMatch(/^https:\/\//);
    }
  });
  it("the apostille notice names the objectors, the France exception, the issuing authorities and no price or date it could not verify", () => {
    const n = NOTICES["birth-12s"][0].text.en;
    for (const w of ["Germany", "Austria", "Greece", "France", "daïra", "Procureur", "9 July 2026"]) expect(n).toContain(w);
    expect(n).not.toMatch(/1,?500|16 August|18 September|24 June/);
  });
  it("covers the four guides that send documents abroad and the passport guide", () => {
    expect(Object.keys(NOTICES).sort()).toEqual(["birth-12s", "civil-status", "criminal-record", "nationality", "passport"]);
  });
});

describe("free search results never show a superseded fee", () => {
  it.each([
    ["New York", { in: "abroad", country: "United States", city: "New York" }],
    ["Washington", { in: "abroad", country: "United States", city: "Washington" }],
    ["Lyon", { in: "abroad", country: "France", city: "Lyon" }],
    ["Milan", { in: "abroad", country: "Italy", city: "Milan" }],
  ])("passport fee questions from %s", async (_, where) => {
    const { instantSearch } = await import("@/lib/instant");
    const { parseWhere } = await import("@/lib/where");
    for (const [q, lang] of [["How much does a passport renewal cost?", "en"], ["Combien coûte le renouvellement du passeport ?", "fr"], ["كم تكلف تجديد جواز السفر؟", "ar"]] as const) {
      const r = instantSearch(q, lang, new Headers(), "", parseWhere(where));
      const shown = JSON.stringify([r.quick, r.pages, r.guides]);
      expect(shown, `${q} @ ${_}`).not.toMatch(/\$\s?75\b|112[.,]50|37[.,]50|56[.,]25/);
    }
  });
});

describe("word-form amounts (QA final re-check H3)", () => {
  it("cgny-fees: the passport book lines carry no superseded amount written in words", () => {
    const lines = text("cgny-fees").split("\n").filter((l) => /passport book/i.test(l));
    expect(lines.length).toBeGreaterThanOrEqual(4);
    for (const l of lines) expect(l, l).not.toMatch(/seventy[- ]five|thirty[- ]seven|one hundred (?:and )?twelve|fifty[- ]six|twenty[- ]five dollars? (?:&|and) /i);
  });
  it("no passport record spells out the old US amounts", () => {
    for (const [id, r] of corpus) {
      if (!/passport/i.test(id)) continue;
      expect(r.text, id).not.toMatch(/seventy[- ]five dollars|one hundred (?:and )?twelve dollars|thirty[- ]seven dollars|fifty[- ]six dollars/i);
    }
  });
});
