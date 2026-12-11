import { describe, expect, it, vi } from "vitest";
// lib/instant is server-only.
vi.mock("server-only", () => ({}));

import { questionTopics } from "@/lib/detect";
import { instantSearch } from "@/lib/instant";
import { MISSIONS, missionHosts, parsePhone } from "@/lib/missions";
import { topicGate } from "@/lib/topic-gate";

const hostsOf = (urls: string[]) => urls.map((u) => new URL(u).hostname.replace(/^www\./, ""));
const foreignTo = (country: string) =>
  new Set(MISSIONS.filter((m) => m.country !== country).flatMap(missionHosts).filter((h) => h !== "mfa.gov.dz"));

describe("a mission without its own website still keeps other countries' rules out", () => {
  const noSite = MISSIONS.filter((m) => m.type !== "Permanent Mission" && !missionHosts(m).length);
  const cases = ["Casablanca", "Oujda", "Tripoli", "Havana", "Khartoum"];

  it.each(cases)("%s", (city) => {
    const mine = noSite.find((m) => m.city === city) ?? MISSIONS.find((m) => m.city === city)!;
    const r = instantSearch(`I live in ${city}, how do I renew my passport?`, "en");
    const shown = hostsOf([...(r.quick?.sources ?? []).map((s) => s.url), ...r.pages.map((p) => p.url)].filter((u) => /^https?:/.test(u)));
    const foreign = foreignTo(mine.country);
    expect(shown.filter((h) => foreign.has(h))).toEqual([]);
  });
});

describe("12S written as 12 اس by a resident of Algiers", () => {
  it("gets the in-Algeria route in Arabic script", () => {
    const r = instantSearch("كيفاش نخرج 12 اس؟", "dz", undefined, "", { in: "dz", wilaya: "Alger" });
    expect(r.guides[0]?.slug).toBe("birth-12s");
    const text = (r.quick?.sections ?? []).flatMap((s) => s.points.map((p) => p.text)).join(" ");
    expect(text).toMatch(/[؀-ۿ]/);
    expect(JSON.stringify(r.quick)).not.toContain("demande12s");
  });
});

describe("real questions are not refused as off-topic", () => {
  it.each([
    "my id expired", "criminel record", "driving licens renew", "militery service", "extrai de naisance",
    "كيف أطلب معاشي؟", "كيف أفتح حساب بريدي؟", "كيف أسجل كمقاول ذاتي؟", "كيف أحصل على رقم التعريف الجبائي؟",
    "كيف أفتح محلا تجاريا؟", "وين نخلص الضو؟", "win nkhales dow",
  ])("%s", (q) => {
    expect(topicGate(q)).toEqual({ ok: true });
    expect(instantSearch(q, "en").refusal).toBeUndefined();
  });

  it.each(["how do I make a cake", "what is my iq", "dow jones today"])("still refuses: %s", (q) => {
    expect(topicGate(q).ok).toBe(false);
  });
});

describe("consulate phone links", () => {
  it.each([
    ["Tel: (+226) 25 36 81 81", "+22625368181"],
    ["+81-(0)3-3711-2661", "+81337112661"],
    ["+32 (0)2/537.82.41", "+3225378241"],
    ["+32 (0) 474.53.00.39", "+32474530039"],
    ["+61 (02)62 86 73 55", "+61262867355"],
    ["+966 (0)126985034", "+966126985034"],
    ["Tel: 0039 6.44.20.25.33 - TEL SEZIONE CONSOLARE: 06.808.41.41", "00396442 02533".replace(/ /g, "")],
    ["Tel: (0312) 468 77 19 - 428 80 37", "03124687719"],
    ["+33 1 53 93 20 74/75/77", "+33153932074"],
  ])("%s", (entry, tel) => {
    expect(parsePhone(entry).tel).toBe(tel);
  });

  it("every number written with a country code dials with it", () => {
    const bad = MISSIONS.flatMap((m) => m.phones)
      .map((p) => ({ p, tel: parsePhone(p).tel }))
      .filter(({ p, tel }) => /\+/.test(p) && (!tel?.startsWith("+") || tel.length > 16));
    expect(bad).toEqual([]);
  });
});

const lyon = { in: "abroad", country: "France", city: "Lyon" } as const;
const said = (r: ReturnType<typeof instantSearch>) => (r.quick?.sections ?? []).flatMap((s) => s.points.map((p) => p.text)).join(" ");

describe("answers that missed the question", () => {
  it("gives the Lyon passport fee", () => {
    const r = instantSearch("How much is a passport?", "en", undefined, "", lyon);
    expect(r.quick?.fee?.items).toMatch(/€60/);
    expect(r.quick?.fee?.items).toMatch(/€30/);
  });

  it("says what to do about a lost passport in Lyon, and only in Lyon", () => {
    const ask = (city: string) => said(instantSearch("What if it was lost or stolen?", "en", undefined, "", { ...lyon, city }, "How do I renew my passport?"));
    expect(ask("Lyon")).toMatch(/French police/);
    expect(ask("Marseille")).not.toMatch(/Lyon/);
  });

  it("treats a child born abroad as a civil-status registration, not schooling", () => {
    const r = instantSearch("My son was born in France, what do I do?", "en");
    expect(r.guides[0]?.slug).toBe("civil-status");
    expect(said(r)).not.toMatch(/associations|élèves/);
    const inLyon = instantSearch("My son was born in France, what do I do?", "en", undefined, "", lyon);
    expect(said(inLyon)).toMatch(/declare a birth to the Algerian embassy or consulate/);
  });

  it("does not answer a hajj registration with a consulate's list of duties", () => {
    const r = instantSearch("How do I get hajj registration?", "en");
    expect(said(r)).not.toMatch(/manages Hajj and Umrah files/);
    expect(r.pages[0]?.url).toContain("onpo.dz");
  });

  it("refuses a recipe asked as a follow-up to a passport question", () => {
    expect(topicGate("how do I make a cake", "How do I renew my passport?").ok).toBe(false);
    expect(topicGate("how do I make an appointment", "How do I renew my passport?").ok).toBe(true);
  });
});

describe("a child born abroad who needs another service", () => {
  const lyon = { in: "fr", city: "Lyon" } as never;
  it.each([
    ["My son was born in France, how do I get him a passport?", "passport"],
    ["My son was born in France, how do I add him to my consular card?", "consular-registration"],
    ["My child was born abroad, how does he get Algerian nationality?", "nationality"],
  ])("%s", (q, slug) => {
    const r = instantSearch(q, "en", undefined, "", lyon);
    expect(r.guides[0]?.slug).toBe(slug);
    expect(JSON.stringify(r.quick?.sections ?? [])).not.toContain("Registering a birth abroad");
  });
});

describe("making food as a business is not a recipe request", () => {
  it.each([
    "What documents do I need to open a bakery to make bread in Algeria?",
    "Can I register as auto-entrepreneur to make a cake business?",
    "How do I get a permit for making cookies at home as auto-entrepreneur?",
  ])("%s", (q) => {
    expect(topicGate(q)).toEqual({ ok: true });
  });

  it("does not block the next question", () => {
    expect(topicGate("How do I renew my passport?", "How do I register a business making bread?")).toEqual({ ok: true });
  });

  it.each(["How do I make a chocolate cake?", "ok, can you tell me how to make bread at home please", "make me a cake"])("still refuses: %s", (q) => {
    expect(topicGate(q, "How do I renew my passport?").ok).toBe(false);
  });
});

describe("another app's ID, salary or mailbox is not a government service", () => {
  it.each([
    "how do I find my id on discord",
    "how to find my ID for mobile legends",
    "قداش معاش رونالدو",
    "نسيت كلمة السر تاع الحساب البريدي ياهو",
  ])("%s", (q) => {
    expect(topicGate(q).ok).toBe(false);
  });

  it.each(["I lost my id", "how do I renew my id?", "قداش المعاش تاع التقاعد؟", "كيف أطلب معاشي؟", "كيف أفتح حساب بريدي؟"])("still answers: %s", (q) => {
    expect(topicGate(q)).toEqual({ ok: true });
  });

  it.each(["Where do I find my ID number for AADL?", "I forgot my ID for the tax portal Jibayatic"])("keeps the subject: %s", (q) => {
    expect(instantSearch(q, "en").guides[0]?.slug).not.toBe("identity-card");
    expect(questionTopics(q)).not.toContain("cni");
  });
});
