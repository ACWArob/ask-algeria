// Regression table for the free quick answers: real homepage / warm-up questions, asked from Oran and from Lyon,
// checked against the guide page or the official page that actually answers them.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("server-only", () => ({}));

import { instantSearch, type InstantResult } from "@/lib/instant";
import { parseWhere, resolveWhere } from "@/lib/where";
import { allMissionHosts } from "@/lib/missions";
import { detectMultiPostCountry, detectPost } from "@/lib/posts";
import { corpusById } from "@/lib/corpus";
import { sourceMeta } from "@/lib/source-meta";
import { recordsByLink } from "@/lib/dead-links";
import { topicGate } from "@/lib/topic-gate";
import type { Locale } from "@/lib/i18n";

const PLACES = {
  oran: parseWhere({ in: "dz", wilaya: "Oran" }),
  lyon: parseWhere({ in: "abroad", country: "France", city: "Lyon" }),
};
type Place = keyof typeof PLACES;
const BOTH: Place[] = ["oran", "lyon"];

const ask = (q: string, lang: Locale, place: Place): InstantResult => instantSearch(q, lang, new Headers(), "", PLACES[place]);
const urls = (r: InstantResult) => (r.quick?.sources ?? []).map((s) => s.url);
/** URL of the source behind the first fact shown. */
const leadUrl = (r: InstantResult) => {
  const n = r.quick?.sections[0]?.points[0]?.sources[0];
  return r.quick?.sources.find((s) => s.n === n)?.url ?? "";
};

describe("Edahabia card questions are answered by the card page", () => {
  const CARD = "poste.dz/services/particular/carte";
  it.each<[Locale, string]>([
    ["en", "How do I order an Edahabia card from Algérie Poste?"],
    ["fr", "Comment commander la carte Edahabia d'Algérie Poste ?"],
    ["ar", "كيف أطلب البطاقة الذهبية من بريد الجزائر؟"],
    ["dz", "كيفاش نطلب الكارطة الذهبية من البوسطة؟"],
  ])("%s: %s", (lang, q) => {
    for (const p of BOTH) expect(leadUrl(ask(q, lang, p)), p).toContain(CARD);
  });
});

describe("Bac results questions lead with the results page", () => {
  it.each<[Locale, string]>([
    ["en", "Where and when are Bac results published?"],
    ["fr", "Où et quand sont publiés les résultats du Bac ?"],
    ["ar", "أين ومتى تُعلن نتائج البكالوريا؟"],
    ["dz", "وين ووقتاش يخرجو نتائج الباك؟"],
  ])("%s: %s", (lang, q) => {
    for (const p of BOTH) expect(leadUrl(ask(q, lang, p)), p).toContain("bac.onec.dz");
  });
});

describe("auto-entrepreneur written in Arabic letters", () => {
  it.each(BOTH)("dz homepage example (%s)", (p) => {
    expect(leadUrl(ask("كيفاش نتسجّل أوطو أونتروبرونور؟", "dz", p))).toContain("anae.dz");
  });
});

describe("a resident in Algeria gets the guide, not a national page about something else", () => {
  it("AADL file follow-up in Arabic shows the AADL guide, not rural-housing decrees", () => {
    const r = ask("كيف أتابع ملف السكن في وكالة عدل؟", "ar", "oran");
    expect(r.quick?.slug).toBe("aadl");
  });
});

describe("the consular card is presented as a service for Algerians abroad", () => {
  it.each<[Locale, string, RegExp]>([
    ["en", "How do I get a consular card?", /living abroad/i],
    ["fr", "Comment obtenir la carte consulaire ?", /résidant à l'étranger/i],
    ["ar", "كيف أحصل على البطاقة القنصلية؟", /المقيمين (?:في |ب)الخارج/],
    ["dz", "كيفاش ندير البطاقة القنصلية؟", /ساكنين برّا/],
  ])("%s: a resident of Oran is told it is for people abroad", (lang, q, abroad) => {
    expect(ask(q, lang, "oran").quick?.sections[0].points[0].text).toMatch(abroad);
  });

  it("licence-plate rules are not a consular-card answer", () => {
    for (const p of BOTH) {
      const r = ask("La carte consulaire se fait le jour même ?", "fr", p);
      expect([...urls(r), ...r.pages.map((x) => x.url)].filter((u) => /plaques/.test(u)), p).toEqual([]);
    }
  });
});

describe("a resident in Algeria is not sent to the abroad-only civil-status steps", () => {
  const ABROAD = /abroad|à l'étranger|في الخارج|بالخارج|برا|برّا|الغربة/i;
  it.each<[Locale, string]>([
    ["en", "Where do I register my marriage?"],
    ["fr", "Comment enregistrer mon mariage ?"],
    ["ar", "كيف أسجّل عقد الزواج؟"],
    ["en", "How do I register a birth?"],
  ])("%s: %s", (lang, q) => {
    const titles = (ask(q, lang, "oran").quick?.sections ?? []).map((s) => s.title ?? "");
    expect(titles.filter((t) => ABROAD.test(t))).toEqual([]);
  });

  it("they get the commune's rules instead", () => {
    expect(ask("Where do I register my marriage?", "en", "oran").quick?.sections[0].title).toMatch(/in Algeria/);
    expect(ask("How do I register a birth?", "en", "oran").quick?.sections[0].points[0].text).toMatch(/commune/);
  });

  it.each(["How do I register a birth?", "How do I register a death?"])("%s — someone in Lyon gets neither the marriage steps nor the commune's rules", (q) => {
    const titles = (ask(q, "en", "lyon").quick?.sections ?? []).map((s) => s.title ?? "");
    expect(titles.filter((t) => /marriage|in Algeria/i.test(t) && !/birth|death/i.test(t))).toEqual([]);
    expect(titles.filter((t) => /in Algeria/.test(t))).toEqual([]);
  });

  it("an Oran resident asking about a body transfer still gets Oran's own page", () => {
    expect(urls(ask("Demande de transfert de corps d'une personne décédée", "fr", "oran")).join()).toContain("wilayaoran.dz");
  });

  it("someone abroad, or a question about abroad, still gets them", () => {
    const abroadTitle = (r: InstantResult) => (r.quick?.sections ?? []).some((s) => ABROAD.test(s.title ?? ""));
    expect(abroadTitle(ask("Where do I register my marriage?", "en", "lyon"))).toBe(true);
    expect(abroadTitle(ask("How do I register a marriage that took place abroad?", "en", "oran"))).toBe(true);
    expect(abroadTitle(ask("How do I register my marriage at the Algerian consulate?", "en", "oran"))).toBe(true);
  });
});

describe("a question with no known service never quotes an unrelated page", () => {
  // Warm-up questions that were answered with another subject's page.
  it.each<[Locale, string, RegExp]>([
    ["en", "does paypal work in Algeria?", /cnas\.dz/],
    ["en", "How do I check the status of my court case online?", /creg\.gov\.dz|poste\.dz/],
    ["en", "how do i become a resident/permanent resident of algeria", /dual-mesrs|energy\.gov|cglyon/],
    ["en", "How much does a fredha cost?", /creg\.gov\.dz|sntf\.dz/],
    ["en", "How do I check if a company name is already taken?", /startup\.dz|asf\.dz/],
    ["en", "Can I check online if my new biometric license is ready?", /anae\.dz/],
    ["fr", "Quelles sont les formalités pour se marier en Algérie ?", /permis|mfdgi|passeport/],
    ["ar", "كيف أقدم شكوى لدى سلطة الضبط ضد متعامل هاتف خصم مني اشتراكات لم أطلبها ورفضت الوكالة إرجاعها؟", /cosob\.dz/],
    ["fr", "Faut il une autorisation pour qu'un mineur sorte d'Algérie avec sa mère ?", /cnrc/],
    ["ar", "ما هي الوثائق المطلوبة لاستخراج رخصة دفن مغترب في الجزائر؟", /%D8%B1%D8%AE%D8%B5|permis-de-conduire/i],
    ["ar", "كيف أقدم شكوى لدى سلطة الضبط ضد متعامل هاتف خصم مني اشتراكات لم أطلبها ورفضت الوكالة إرجاعها؟", /anpp\.dz/],
  ])("%s: %s", (lang, q, unrelated) => {
    for (const p of BOTH) expect(urls(ask(q, lang, p)).filter((u) => unrelated.test(u)), p).toEqual([]);
  });

  it("a page titled for the question is still quoted", () => {
    expect(urls(ask("Faut il une autorisation pour qu'un mineur sorte d'Algérie avec sa mère ?", "fr", "oran")).join()).toContain("wilayaoran.dz");
  });
});

describe("a traveller's customs question is not answered with the micro-import trading rules", () => {
  it.each<[Locale, string]>([
    ["en", "What's the customs allowance for a tourist entering Algeria?"],
    ["fr", "que va t on nous demander à la douane en arrivant à Alger ?"],
  ])("%s: %s", (lang, q) => {
    for (const p of BOTH) expect(urls(ask(q, lang, p)).filter((u) => /anae\.dz/.test(u)), p).toEqual([]);
  });

  it("someone asking about micro-import still gets those rules", () => {
    expect(urls(ask("Quelles sont les règles du micro-import ?", "fr", "oran")).join()).toContain("anae.dz");
  });
});

describe("leaving the consular register", () => {
  it.each<[Locale, string]>([
    ["en", "How do I deregister from the consulate?"],
    ["fr", "Comment me désinscrire du consulat ?"],
  ])("%s: %s is answered about the register, not criminal records or passports", (lang, q) => {
    for (const p of BOTH) {
      const r = ask(q, lang, p);
      expect((r.quick?.sections ?? []).flatMap((s) => [s.title ?? "", ...s.points.map((x) => x.text)]).join(" "), p).toMatch(
        /deregistration|radiation|retour définitif/i,
      );
      expect((r.quick?.sources ?? []).filter((s) => /casier|passeport|criminal/i.test(s.title)), p).toEqual([]);
    }
  });
});

describe("getting married in Algeria", () => {
  it.each<[Locale, string]>([
    ["en", "What are the formalities to get married in Algeria?"],
    ["fr", "Quelles sont les formalités pour se marier en Algérie ?"],
  ])("%s: %s gives the marriage file", (lang, q) => {
    for (const p of BOTH) {
      const r = ask(q, lang, p);
      const text = (r.quick?.sections ?? []).flatMap((s) => s.points.map((x) => x.text)).join(" ");
      expect(text, p).toMatch(/medical certificate|certificat médical/i);
    }
  });
});

describe("nationality certificate from abroad", () => {
  it.each<[Locale, string, RegExp]>([
    ["en", "How do I get a nationality certificate?", /diplomatic or consular mission/i],
    ["ar", "كيف أستخرج شهادة الجنسية؟", /ممثلية دبلوماسية أو قنصلية/],
  ])("%s: someone in Lyon is told where to ask", (lang, q, where) => {
    const text = (ask(q, lang, "lyon").quick?.sections ?? []).flatMap((s) => s.points.map((x) => x.text)).join(" ");
    expect(text).toMatch(where);
  });
});

it("quotes the sourced Lyon passport fees (28 and 48 pages) in French free search", () => {
  const result = ask("Combien coûte le renouvellement du passeport à Lyon ?", "fr", "lyon");
  expect(result.quick?.fee?.items).toMatch(/28 pages : 40 € adultes.*48 pages : 60 € adultes/);
  expect(result.quick?.fee?.sources.length).toBeGreaterThan(0);
});

describe("every homepage and warm-up question, from Oran and from Lyon", () => {
  it("never quotes another residence's offices, and every cited page is one we hold", () => {
    const read = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
    const questions = read<{ q: string; lang: Locale }[]>("qa/warmup-questions.json");
    for (const lang of ["en", "fr", "ar", "dz"] as const) {
      const { ask: a } = read<{ ask: { exampleList: string[]; exampleMixed: string[] } }>(`lib/i18n/${lang}.json`);
      questions.push(...[...a.exampleList, ...a.exampleMixed].map((q) => ({ q, lang })));
    }
    const unique = [...new Map(questions.map((x) => [`${x.lang} ${x.q}`, x])).values()];
    const host = (d: string) => d.replace(/^www\./, "").toLowerCase();
    const wilayas = new Set(read<{ domain: string; category?: string }[]>("data/sources.json").filter((s) => s.category === "wilayas").map((s) => host(s.domain)));
    const missions = new Set([...allMissionHosts()].map(host));
    const lyonOwn = new Set(resolveWhere(PLACES.lyon)!.domains.map(host));
    const held = new Set([...corpusById().values()].flatMap((r) => [r.url, sourceMeta(r.id)?.archivedUrl]));
    const bad: string[] = [];
    for (const { q, lang } of unique) {
      if (!topicGate(q, "").ok) continue;
      for (const p of BOTH) {
        // A question that names its own place ("au Portugal", "à Grenoble") is answered for that place.
        if (detectPost(q) || detectMultiPostCountry(q)) continue;
        for (const s of ask(q, lang, p).quick?.sources ?? []) {
          const d = host(s.domain);
          const wrong = p === "oran" ? missions.has(d) : wilayas.has(d) || (missions.has(d) && !lyonOwn.has(d));
          // The guide's point may cite several consulates for a rule that is theirs and ours alike.
          if (wrong && ask(q, lang, p).quick?.from === "pages") bad.push(`${p} ${q} → ${d}`);
          if (!held.has(s.url)) bad.push(`${p} ${q} → not in corpus: ${s.url}`);
        }
      }
    }
    expect(bad).toEqual([]);
  }, 240_000);
});

describe("a CASNOS question is answered with the CASNOS steps", () => {
  it.each<[Locale, string]>([
    ["fr", "Comment s'affilier à la CASNOS ?"],
    ["en", "How do I register with CASNOS as self-employed?"],
  ])("%s: %s", (lang, q) => {
    for (const p of BOTH) expect(ask(q, lang, p).quick?.sections[0].title, p).toMatch(/CASNOS/);
  });
});

describe("dead official links are replaced by the saved copy", () => {
  // Checked 2026-12-09: casnos.com.dz no longer resolves and the CNRC tariff page returns 404.
  it.each<[Locale, string]>([
    ["fr", "Comment s'affilier à la CASNOS ?"],
    ["fr", "Quels sont les tarifs du registre de commerce ?"],
  ])("%s: %s", (lang, q) => {
    for (const p of BOTH) {
      const r = ask(q, lang, p);
      const all = [...urls(r), ...r.pages.map((x) => x.url)];
      expect(all.filter((u) => /^https?:\/\/(?:www\.)?casnos\.com\.dz|^https:\/\/sidjilcom\.cnrc\.dz\/fr\/tarifs/.test(u)), p).toEqual([]);
      expect(all.some((u) => u.startsWith("https://web.archive.org/") && /casnos|sidjilcom/.test(u)), p).toBe(true);
    }
  });
});

describe("written answers still receive a page whose link was replaced", () => {
  it("every quick-answer source resolves back to its corpus record", () => {
    const byUrl = recordsByLink();
    for (const q of ["Comment s'affilier à la CASNOS ?", "Quels sont les tarifs du registre de commerce ?"]) {
      const sources = ask(q, "fr", "oran").quick?.sources ?? [];
      expect(sources.length, q).toBeGreaterThan(0);
      expect(sources.filter((s) => !byUrl.has(s.url.replace(/\/$/, ""))).map((s) => s.url), q).toEqual([]);
    }
  });
});

describe("an entry-visa question is not answered with the visa-extension file", () => {
  it.each<[Locale, string]>([
    ["en", "Do British friends need a visa to attend my wedding in Algeria?"],
    ["fr", "Quel visa dois je demander et a qui pour aller en Algérie ?"],
    ["ar", "السلام عليكم ورحمة الله. كيف ابدا التأشيرة"],
  ])("%s: %s", (lang, q) => {
    for (const p of BOTH) expect(urls(ask(q, lang, p)).filter((u) => /prolongation|%d8%aa%d9%85%d8%af%d9%8a%d8%af/i.test(u)), p).toEqual([]);
  });

  it("someone extending a visa still gets it", () => {
    expect(urls(ask("Comment prolonger mon visa en Algérie ?", "fr", "oran")).join()).toMatch(/prolongation/);
  });
});

describe("an internet-offers question is not answered with online court services", () => {
  it("fr: offres de connexion Internet", () => {
    for (const p of BOTH) {
      const r = ask("Quelles sont les différentes offres de connexion Internet disponibles en Algérie?", "fr", p);
      expect(urls(r).filter((u) => /mjustice/.test(u)), p).toEqual([]);
    }
  });
});
