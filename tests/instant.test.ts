import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { instantSearch, snippet } = await import("@/lib/instant");

describe("instant search (no AI)", () => {
  it("cuts a snippet around the query words", () => {
    const text = `${"intro ".repeat(80)}Pour renouveler le passeport biométrique il faut la carte consulaire. ${"fin ".repeat(80)}`;
    const s = snippet(text, "renouveler passeport");
    expect(s).toContain("passeport biométrique");
    expect(s.length).toBeLessThan(260);
  });

  it("recognizes Darija possessives and attached articles as the same service terms", async () => {
    const { expandQuery } = await import("@/lib/synonyms");
    for (const [text, topic] of [["كيفاش نجدد باسبوري", "passport"], ["بغيت نبدل بجوازها", "passport"], ["نخلص لبوسطة", "post"], ["وجوازي", "passport"]] as const) {
      expect(expandQuery(text).concepts, text).toContain(topic);
    }
  });

  it("common misspellings still reach the right guide", () => {
    const cases: [string, string][] = [
      ["pasport renual", "passport"],
      ["passprt renewal", "passport"],
      ["renew pasport", "passport"],
      ["acte de naissence", "birth-12s"],
      ["wach lazem bach ndir carte nationale", "identity-card"],
    ];
    for (const [q, slug] of cases) expect(instantSearch(q, "en").guides.map((g) => g.slug), q).toContain(slug);
  });

  it("a lost or stolen passport gets the loss section first, not the first-passport one", () => {
    const cases: [string, "en" | "fr" | "ar" | "dz"][] = [
      ["i lost my passport", "en"],
      ["my passport was stolen", "en"],
      ["j'ai perdu mon passeport", "fr"],
      ["dda3li l passeport", "dz"],
    ];
    for (const [q, lang] of cases) {
      const r = instantSearch(q, lang, undefined, "", { in: "dz", wilaya: "Oran" });
      expect(r.quick?.sections[0]?.title, q).toBe(
        { en: "Renewal, loss or theft, living in Algeria", fr: "Renouvellement, perte ou vol, résident en Algérie", ar: "", dz: "التجديد، الضياع ولا السرقة، ساكن في الدزاير" }[lang],
      );
    }
  });

  it("names the person's office in the reader's language", () => {
    const lyon = { in: "abroad" as const, country: "France", city: "Lyon" };
    expect(instantSearch("carte consulaire", "fr", undefined, "", lyon).office?.name).toBe("Consulat général d'Algérie à Lyon");
    expect(instantSearch("بطاقة قنصلية", "ar", undefined, "", lyon).office?.name).toBe("القنصلية العامة للجزائر في ليون");
    expect(instantSearch("consular card", "en", undefined, "", lyon).office?.name).toBe("Consulate General of Algeria in Lyon");
  });

  it("someone who says they live abroad but not the city gets the abroad steps, not the in-Algeria ones", () => {
    const cases: [string, "en" | "fr" | "ar" | "dz", Parameters<typeof instantSearch>[4]][] = [
      ["I live in France and want to renew my passport", "en", undefined],
      ["rani fi fransa w bghit njadded passeport", "dz", undefined],
      ["how do I renew my passport", "en", { in: "abroad", country: "France" }],
    ];
    for (const [q, lang, where] of cases) {
      const r = instantSearch(q, lang, undefined, "", where);
      const titles = (r.quick?.sections ?? []).map((x) => x.title).join(" / ");
      expect(titles, q).not.toMatch(/living in Algeria|ساكن في الدزاير/);
      expect(titles, q).not.toBe("");
    }
  });

  it("answers an AADL 3 first-payment question from the official decree", () => {
    const result = instantSearch("شحال نخلص في أول دفعة عدل 3؟", "dz");
    expect(result.quick?.sections[0]?.points[0]?.text).toContain("10%");
    expect(result.quick?.sources[0]?.url).toContain("F2024043.pdf");
  });

  it("the justice word العدلية is not the AADL housing agency (عدل)", () => {
    expect(instantSearch("كيف أستخرج صحيفة السوابق العدلية", "ar").guides.map((g) => g.slug)).toEqual(["criminal-record"]);
    expect(instantSearch("التسجيل في عدل 3", "ar").guides.map((g) => g.slug)).toContain("aadl");
    expect(instantSearch("سجلت لعدل 3 واش ندير", "dz").guides.map((g) => g.slug)).toContain("aadl");
  });

  it("uses Lyon’s own official page for a passport renewal", () => {
    const lyon = { in: "abroad" as const, country: "France", city: "Lyon" };
    const result = instantSearch("Comment renouveler mon passeport biométrique ?", "fr", undefined, "", lyon);
    // Lyon's live consulate site (refreshed 13 Dec 2026), not the older mfa.gov.dz copy of its pages.
    expect(result.pages[0]?.url).toBe("https://consulat-lyon-algerie.fr/les-principales-missions-dun-consulat/passeport/");
    expect(result.quick?.sources[0]?.domain).toBe("consulat-lyon-algerie.fr");
  });

  it("finds Montreal’s birth-transcription procedure after a baby is born there", () => {
    const montreal = { in: "abroad" as const, country: "Canada", city: "Montreal" };
    const result = instantSearch("my baby was born in Montreal, how do I register the birth with the Algerian consulate", "en", undefined, "", montreal);
    expect(result.pages.slice(0, 3).map((page) => page.url)).toContain("https://cgmontreal.mfa.gov.dz/fr/consular-services/civil-status-1/ranscription-of-civil-records");
  });

  it("answers Montreal consular registration in Arabic and Darija without criminal-record advice", () => {
    const montreal = { in: "abroad" as const, country: "Canada", city: "Montreal" };
    for (const [q, lang] of [["كيف أسجل في القنصلية؟", "ar"], ["كيفاش نسجل في القنصلية؟", "dz"]] as const) {
      const result = instantSearch(q, lang, undefined, "", montreal);
      expect(result.guides[0]?.slug).toBe("consular-registration");
      expect(result.quick?.sources.map((source) => source.domain)).toEqual(["joradp.dz"]);
      const advice = result.quick?.sections.flatMap((section) => section.points.map((point) => point.text)).join(" ");
      expect(advice).toMatch(/خمس سنين|خمس سنوات/);
      expect(advice).not.toMatch(/السوابق|الكازيي/);
      // The label is in the reader's language; the number is untouched.
      expect(result.mission?.phones.join(" ")).toContain(": 514-846-0442");
    }
  });

  it("asking how to get a consular card never answers with the deregistration steps", () => {
    const lyon = { in: "abroad" as const, country: "France", city: "Lyon" };
    for (const [q, lang] of [["how do I get a consular card", "en"], ["carte consulaire", "fr"], ["البطاقة القنصلية", "ar"]] as const) {
      const titles = (instantSearch(q, lang, undefined, "", lyon).quick?.sections ?? []).map((x) => x.title ?? "").join(" / ");
      expect(titles, q).not.toMatch(/Deregistration|Radiation|الشطب/);
    }
    // Ordinary registration questions that happen to say "leaving", "rentré" or "cancel" are not about deregistering.
    for (const q of ["I am leaving Algeria for France, how do I register at the consulate?", "je suis rentré en France, comment m'inscrire au consulat", "cancel my consular card appointment"]) {
      const titles = (instantSearch(q, "en", undefined, "", lyon).quick?.sections ?? []).map((x) => x.title ?? "").join(" / ");
      expect(titles, q).not.toMatch(/Deregistration/);
    }
    // Asked about leaving the register, that section is the answer.
    const r = instantSearch("how do I cancel my consular registration, I am returning to Algeria for good", "en", undefined, "", lyon);
    expect((r.quick?.sections ?? []).map((x) => x.title).join(" ")).toMatch(/Deregistration/);
  });

  it("drops pages that only share a qualifier or use the subject word once in passing", () => {
    // The Startup label page says "renouveler" and calls the label a "passeport" once.
    const r = instantSearch("How do I renew my passport? I live in Lyon", "en");
    expect(r.pages.some((p) => p.domain === "startup.dz")).toBe(false);
    expect(r.pages.length).toBeGreaterThan(2);
  });

  it("someone living in Algeria gets the guide's in-Algeria passport points, not the rules for Algerians abroad", () => {
    const r = instantSearch("how do I renew my passport", "en", undefined, "", { in: "dz", wilaya: "Oran" });
    expect(r.quick?.from).toBe("guide");
    expect(r.quick?.sections[0].title).toMatch(/living in Algeria/);
    const text = r.quick!.sections.flatMap((x) => x.points.map((p) => p.text)).join(" ");
    expect(text).not.toMatch(/consulate|abroad|London|Washington/i);
  });

  it("uses the latest service and office for a contextual follow-up without AI", () => {
    const earlier = "How do I get an AADL apartment? | How do I renew my passport in Algiers?";
    const r = instantSearch("What about a minor?", "en", undefined, "", null, earlier);
    expect(r.office?.place).toBe("Alger");
    expect(r.guides[0]?.slug).toBe("passport");
    expect(r.quick?.sections.flatMap((section) => section.points.map((point) => point.text)).join(" ")).toMatch(/minor|child/i);
    expect(r.quick?.sources.length).toBeGreaterThan(0);
  });

  it("a typed follow-up that names no service stays on the last one (live: photos went to train cards)", () => {
    const lyon = { in: "abroad" as const, country: "France", city: "Lyon" };
    const cases: [string, "en" | "fr" | "ar" | "dz"][] = [
      ["how many photos do I need?", "en"],
      ["Do I need an appointment?", "en"],
      ["combien de photos faut-il ?", "fr"],
      ["كم صورة أحتاج؟", "ar"],
      ["شحال من تصويرة لازم؟", "dz"],
    ];
    for (const [q, lang] of cases) {
      const r = instantSearch(q, lang, undefined, "", lyon, "how do I renew my passport");
      expect(r.guides[0]?.slug, q).toBe("passport");
      const text = [...r.pages.map((p) => `${p.domain} ${p.title}`), ...(r.quick?.sources ?? []).map((x) => JSON.stringify(x))].join(" ");
      expect(text, q).not.toMatch(/sntf|dual-mesrs/i);
    }
  });

  it("keeps a new service independent of the previous question", () => {
    const r = instantSearch("What about CNAS registration?", "en", undefined, "", null, "How do I renew my passport in Lyon?");
    expect(r.guides[0]?.slug).toBe("cnas");
    expect(r.office?.place).not.toBe("Lyon");
  });

  it("prioritizes passport pages when newborn describes the applicant", () => {
    const r = instantSearch("passport for newborn baby", "en");
    expect(r.pages.slice(0, 3).some((page) => /passport|passeport|mineur|minor|جواز/i.test(`${page.title} ${page.url}`))).toBe(true);
    const birth = instantSearch("register birth of my newborn in London", "en");
    expect(birth.pages.slice(0, 3).some((page) => /birth|naissance/i.test(`${page.title} ${page.url}`))).toBe(true);
  });

  it("returns the guide and official pages for a passport question, without wilaya pages for someone abroad", () => {
    const r = instantSearch("I live in Lyon, how do I renew my passport?", "en");
    expect(r.guides.map((g) => g.slug)).toContain("passport");
    expect(r.office?.inAlgeria).toBe(false);
    expect(r.pages.length).toBeGreaterThan(0);
    expect(r.pages.some((p) => p.domain.startsWith("wilaya"))).toBe(false);
  });

  it("keeps the change-of-address procedure distinct from a consulate address lookup", () => {
    const result = instantSearch("change of address consulate", "en");
    expect(result.pages.slice(0, 3).some((page) => /transfert|transfer|residence|résidence/i.test(page.title + page.url))).toBe(true);
  });

  it("asks where the consulate is before showing its hours", () => {
    const result = instantSearch("واش القنصلية محلولة نهار الجمعة؟ وواش يسدّو في العيد؟", "dz");
    expect(result.askPlace?.chips).toContain("فرانسا");
    expect(result.pages).toEqual([]);
    expect(result.quick).toBeUndefined();
  });

  it.each([
    ["I'm a US citizen going to Algiers for two weeks. What does the tourist visa cost and how early should I apply?", "en", /cgsanfrancisco.*visa/],
    ["بنتي تقرا في فرنسا و عندها منحة. شنو الوثائق اللي خاصها تعطي للقنصلية باش يتعالج ملف المنحة؟", "dz", /etudiants-boursiers|suivi-des-boursiers/],
    ["Rani f Londres w bghit n3mel procuration l khouya bach ybi3 l'appartement. Wach lazmen nji ana bidi?", "dz", /london.*power-of-attorney/],
  ] as const)("finds an official source for %s", (question, lang, expected) => {
    const result = instantSearch(question, lang);
    expect(result.pages.slice(0, 3).some((page) => expected.test(page.url))).toBe(true);
  });

  it("finds Nantes’s tourist visa checklist when the trip is to Algiers", () => {
    const question = "Je suis français et je veux visiter Alger. Quels documents faut-il pour un visa touristique à Nantes, et quel est le délai ?";
    const result = instantSearch(question, "fr");
    expect(result.pages.slice(0, 3).map((page) => page.url)).toContain("https://consulat-nantes-algerie.fr/visas/visa-touristique/");
  });

  it("routes a Dubai power-of-attorney question to the Dubai consulate", () => {
    const result = instantSearch("كيف أعمل وكالة في دبي لأخي في الجزائر", "ar");
    expect(result.office?.site).toContain("cgdubai.mfa.gov.dz");
    expect(result.pages.slice(0, 3).map((page) => page.domain)).toContain("cgdubai.mfa.gov.dz");
  });

  it("finds the Arabic Defence Ministry overview for the national service age and duration", () => {
    const result = instantSearch("ما هي مدة الخدمة الوطنية ومن يجب عليه أداؤها؟", "ar", undefined, "", { in: "dz", wilaya: "Alger" });
    expect(result.pages.slice(0, 3).map((page) => page.url)).toContain("https://www.mdn.dz/site_principal/sommaire/service/presentation_ar.php");
  });

  it("uses the identity card procedure for a CNIBE question", () => {
    const result = instantSearch("kifach ndir carte d'identité biométrique", "dz", undefined, "", { in: "dz", wilaya: "Constantine" });
    expect(result.quick?.slug).toBe("identity-card");
    expect(result.quick?.sources[0]?.url).toContain("carte-nationale-didentite");
    expect(result.quick?.fee).toBeUndefined();
  });

  it("answers contact questions with the mission's details", () => {
    const r = instantSearch("phone number of the consulate in London", "en");
    expect(r.mission?.name).toMatch(/London/);
  });

  it("offers place chips when the procedure depends on where they live, then narrows by place", () => {
    const first = instantSearch("how do I renew my passport?", "en");
    expect(first.askPlace?.chips).toContain("France");
    const france = instantSearch("how do I renew my passport?", "en", undefined, "France");
    expect(france.askPlace?.chips).toContain("Lyon");
    const lyon = instantSearch("how do I renew my passport?", "en", undefined, "France Lyon");
    expect(lyon.askPlace).toBeUndefined();
    expect(lyon.office?.name).toMatch(/Lyon/);
    expect(instantSearch("how do I renew my passport?", "en", undefined, "Canada").askPlace?.chips).toEqual(["Montreal", "Ottawa", "Toronto"]);
    expect(instantSearch("how do I renew my passport?", "en", undefined, "I live in Algeria").office?.inAlgeria).toBe(true);
  });

  it("someone in a country whose embassy has no website gets no other country's consulate rules", () => {
    // Ethiopia: the embassy has no site of its own, so London / Milan / New York pages used to fill the answer.
    const ethiopia = { in: "abroad" as const, country: "Ethiopia" };
    for (const q of ["how do I renew my passport", "consular registration"]) {
      const r = instantSearch(q, "en", undefined, "", ethiopia);
      const domains = [...(r.quick?.sources ?? []).map((s) => s.domain), ...r.pages.map((p) => p.domain)];
      expect(domains.length, q).toBeGreaterThan(0);
      expect(domains.filter((d) => /cglondon|cgmilan|embwashington|algeria-cgny|algerian-consulate/.test(d)), q).toEqual([]);
    }
  });

  it("consular registration doesn't bring up vehicle registration pages", () => {
    const r = instantSearch("consular registration", "en", undefined, "", { in: "abroad", country: "Ethiopia" });
    expect([...r.pages.map((p) => p.title), ...(r.quick?.sources ?? []).map((s) => s.title)].join(" ")).not.toMatch(/véhicule|vehicle/i);
  });

  it("uses the connection's location only for location-dependent questions", () => {
    const h = new Headers({ "x-vercel-ip-country": "US", "x-vercel-ip-country-region": "CO", "x-vercel-ip-city": "Boulder" });
    // A stolen SIM or a CNAS question is not answered "for Boulder, Colorado" with San Francisco pages.
    expect(instantSearch("On m'a volé mon téléphone avec ma puce, que dois-je faire ?", "fr", h).office).toBeUndefined();
    expect(instantSearch("how much are CNAS family allowances per child", "en", h).office).toBeUndefined();
    expect(instantSearch("How do I renew my Algerian passport?", "en", h).office?.name).toMatch(/San Francisco/);
  });

  it("works in Arabic and Darija", () => {
    expect(instantSearch("كيفاش نخرج شهادة الميلاد 12 خ", "dz").guides.map((g) => g.slug)).toContain("birth-12s");
    expect(instantSearch("كيف أستخرج صحيفة السوابق العدلية", "ar").pages.length).toBeGreaterThan(0);
  });
});

describe("quick answer never quotes another consulate's own notice", () => {
  it("someone in Marseille doesn't get the Bordeaux consulate's text as the answer", async () => {
    const { instantSearch } = await import("@/lib/instant");
    const r = instantSearch("renouvellement passeport, j'habite à Marseille", "fr", new Headers(), "", null);
    expect(r.office?.name ?? "").toMatch(/Marseille/);
    const quoted = JSON.stringify(r.quick ?? {});
    expect(quoted).not.toMatch(/consulat-bordeaux|Bordeaux/i);
    // Other consulates' pages may still be listed as links below the answer.
  });
});

describe("passport steps for Algerians abroad whose consulate has no page of its own", () => {
  it("Lyon and Montreal get the Ministry's checklist in the reader's language, not raw French page text", async () => {
    const { instantSearch } = await import("@/lib/instant");
    const { parseWhere } = await import("@/lib/where");
    for (const [city, country] of [["Lyon", "France"], ["Montreal", "Canada"]]) {
      const w = parseWhere({ in: "abroad", country, city });
      const en = instantSearch("How do I renew my passport?", "en", new Headers(), "", w);
      expect(en.quick?.from).toBe("guide");
      expect(en.quick?.sources.map((s) => s.domain)).toContain("interieur.gov.dz");
      expect(JSON.stringify(en.quick)).toMatch(/Algerians living abroad/);
      const dz = instantSearch("kifach njaded el passeport?", "dz", new Headers(), "", w);
      expect(dz.quick?.from).toBe("guide");
      expect(dz.quick?.sections[0].points[0].text).toMatch(/[؀-ۿ]/);
    }
  });
  it("someone in Algeria never gets the abroad checklist", async () => {
    const { instantSearch } = await import("@/lib/instant");
    const { parseWhere } = await import("@/lib/where");
    const w = parseWhere({ in: "dz", wilaya: "Alger" });
    expect(w).not.toBeNull();
    const r = instantSearch("How do I renew my passport?", "en", new Headers(), "", w);
    expect(JSON.stringify(r.quick ?? {})).not.toMatch(/Algerians living abroad/);
  });
});

describe("ID card questions and wilaya portals", () => {
  it("English 'ID card' is the ID card topic and gets the guide in English", async () => {
    const { questionTopics } = await import("@/lib/detect");
    expect(questionTopics("How do I get the biometric ID card?")).toContain("cni");
    expect(questionTopics("renew my id-card")).toContain("cni");
    expect(questionTopics("I did it, can I pay online?")).not.toContain("cni");
    const { instantSearch } = await import("@/lib/instant");
    const { parseWhere } = await import("@/lib/where");
    const r = instantSearch("How do I get the biometric ID card?", "en", new Headers(), "", parseWhere({ in: "abroad", country: "Canada", city: "Montreal" }));
    expect(r.quick?.from).toBe("guide");
  });
  it("someone in Algiers isn't quoted Oran's wilaya pages", async () => {
    const { instantSearch } = await import("@/lib/instant");
    const { parseWhere } = await import("@/lib/where");
    const w = parseWhere({ in: "dz", wilaya: "Alger" });
    expect(w).not.toBeNull();
    for (const q of ["How do I get a marriage certificate?", "How do I get the biometric ID card?"]) {
      const r = instantSearch(q, "en", new Headers(), "", w);
      // Oran's raw page text is never quoted as the answer (a curated guide point may still credit Oran's page).
      const quotedOran = r.quick?.from === "pages" && r.quick.sources.some((x) => x.domain === "wilayaoran.dz");
      expect(quotedOran, q).toBe(false);
    }
  });
});

describe("wilaya portals in Algeria", () => {
  it("someone in Oran still gets Oran's own pages", async () => {
    const { instantSearch } = await import("@/lib/instant");
    const { parseWhere } = await import("@/lib/where");
    const w = parseWhere({ in: "dz", wilaya: "Oran" });
    expect(w).not.toBeNull();
    const r = instantSearch("How do I get a marriage certificate?", "fr", new Headers(), "", w);
    expect(r.quick).toBeTruthy();
    expect(JSON.stringify(r.quick)).toMatch(/wilayaoran|civil|état civil|mariage/i);
  });
});

describe("scholarships abroad (free search miss)", () => {
  it("a phrase inside a longer concept ('études à l'étranger') doesn't also count as 'living abroad'", async () => {
    const { expandQuery } = await import("@/lib/synonyms");
    expect(expandQuery("bourse études à l'étranger").concepts).toEqual(["scholarship"]);
    for (const [q, lang] of [["bourse études à l'étranger", "fr"], ["scholarships abroad", "en"]] as const) {
      const top = instantSearch(q, lang).pages.slice(0, 3);
      expect(top.some((p) => /bourse|boursier|scholar/i.test(`${p.title} ${p.url}`)), q).toBe(true);
    }
  });
});

describe("naming their own country keeps the saved city", () => {
  it("France + saved Nantes stays Nantes; another country replaces it", async () => {
    const { instantSearch } = await import("@/lib/instant");
    const nantes = { in: "abroad", country: "France", city: "Nantes" } as const;
    const r = instantSearch("transcrire mon mariage célébré en France à l'état civil algérien", "fr", undefined, "", nantes);
    expect(r.office?.name).toMatch(/Nantes/);
    expect(r.pages[0]?.url).toMatch(/nantes/);
    const sn = instantSearch("kifach ndir sursis ta3 service national w ana fi fransa", "dz", undefined, "", nantes);
    expect(sn.office?.name).toMatch(/نانت/);
    const uk = instantSearch("transcrire mon mariage célébré au Canada", "fr", undefined, "", nantes);
    expect(uk.office?.name ?? "").not.toMatch(/Nantes|نانت/);
  });
  it("no location at all: no quick answer under the 'where do you live?' chips (it would mix Algeria and abroad)", () => {
    for (const [q, l] of [["how do I renew my passport?", "en"], ["renouvellement passeport", "fr"], ["كيف أجدد جواز السفر", "ar"]] as const) {
      const r = instantSearch(q, l);
      expect(r.askPlace, q).toBeTruthy();
      expect(r.quick, q).toBeUndefined();
    }
    // Once they pick, it is there.
    expect(instantSearch("how do I renew my passport?", "en", undefined, "France Lyon").quick).toBeTruthy();
  });
});

describe("off-topic and empty questions with a known place (2026-12-06 launch test)", () => {
  const lyon = { in: "abroad", country: "France", city: "Lyon" } as const;
  it("a question with no service in it matches nothing but the place name: no pages, no quick answer", () => {
    for (const [q, l] of [["What is the best pizza in Lyon?", "en"], ["quelle est la meilleure pizza à Lyon ?", "fr"], ["help", "en"]] as const) {
      const r = instantSearch(q, l, undefined, "", lyon);
      expect(r.pages, q).toEqual([]);
      expect(r.quick, q).toBeUndefined();
    }
  });
  it("a real question that names the place keeps its results", () => {
    const r = instantSearch("What are the opening hours of the consulate in Lyon?", "en", undefined, "", lyon);
    expect(r.office?.name).toMatch(/Lyon/);
    const p = instantSearch("renew passport Lyon", "en", undefined, "", lyon);
    expect(p.pages.length).toBeGreaterThan(0);
  });
});

describe("office contact questions answer with the office card, not with unrelated page lines", () => {
  const lyon = { in: "abroad", country: "France", city: "Lyon" } as const;
  it("opening hours of the consulate in Lyon: the card is there, no train-station hours or visa-form fields under it", () => {
    for (const [q, l] of [["What are the opening hours of the consulate?", "en"], ["Quelle est l'adresse du consulat ?", "fr"]] as const) {
      const r = instantSearch(q, l, undefined, "", lyon);
      expect(r.mission?.hours ?? r.mission?.address, q).toBeTruthy();
      if (r.quick) expect(r.quick.from, q).not.toBe("pages");
      const lyonHosts = /lyon|amb-algerie/;
      for (const p of r.pages) expect(p.domain, `${q} ${p.domain}`).toMatch(lyonHosts);
    }
  });
  it("no saved place: the connection's office card still shows, with no passport or laissez-passer lines", () => {
    const h = new Headers({ "x-vercel-ip-country": "US", "x-vercel-ip-country-region": "CO", "x-vercel-ip-city": "Colorado Springs" });
    const r = instantSearch("opening hours of the consulate", "en", h);
    expect(r.mission?.name).toBeTruthy();
    expect(r.quick?.from === "pages").toBeFalsy();
  });
});

describe("a place the person said they live in, earlier in the chat, beats the saved place", () => {
  const montreal = { in: "abroad", country: "Canada", city: "Montreal" } as const;
  it("'I live in Marseille…' then a follow-up stays on Marseille", () => {
    const r = instantSearch("and for my son who is 10?", "en", undefined, "I live in Marseille, how do I renew my passport?", montreal);
    expect(r.office?.name).toMatch(/Marseille/);
  });
  it("the free follow-up search gets the earlier question as `previous`, and uses it the same way", () => {
    const r = instantSearch("and for my son who is 10?", "en", undefined, "", montreal, "I live in Marseille, how do I renew my passport?");
    expect(r.office?.name).toMatch(/Marseille/);
  });
  it("a place that is only mentioned (nationality, trip) does not replace the saved place", () => {
    const r = instantSearch("and what do I bring?", "en", undefined, "visa for tourists from Spain", montreal);
    expect(r.office?.name ?? "").toMatch(/Montreal/);
  });
});

describe("follow-ups keep their results after the off-topic filter", () => {
  it("'and for my son who is 10?' after a passport question still finds pages", () => {
    const lyon = { in: "abroad", country: "France", city: "Lyon" } as const;
    const r = instantSearch("and for my son who is 10?", "en", undefined, "renew my passport", lyon, "renew my passport");
    expect(r.pages.length).toBeGreaterThan(0);
  });
});
