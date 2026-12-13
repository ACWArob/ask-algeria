import "server-only";
import type { Locale } from "@/lib/i18n";
import { BIRTH_REGISTRATION, glossaryQueries, questionTopics } from "@/lib/detect";
import { detectMultiPostCountry, detectPost, LOCATION_FIRST, postFromGeo, readGeo, residenceText, WILAYAS, type PostHint } from "@/lib/posts";
import { allMissionHosts, isMissionContactQuestion, missionPostFromText, missionHosts, nationalityCountry, locationDependent, matchMissions, MISSIONS, otherMissionHosts, officeCountry, mentionsMission, missionName } from "@/lib/missions";
import { coversOwnWords, coversTopic, guideAnswer, pageOnTopic, quickAnswer, titleNamesQuestion, type QuickPage } from "@/lib/quick-answer";
import { isAbroadOnlyPage, searchChunks } from "@/lib/search";
import { expandQuery } from "@/lib/synonyms";
import { corpusById } from "@/lib/corpus";
import { liveUrl } from "@/lib/dead-links";
import { GUIDES } from "@/lib/guides";
import sourcesJson from "@/data/sources.json";
import { resolveWhere, whereCountry, type Where } from "@/lib/where";
import { askCity, askCountry } from "@/lib/clarify";
import { localHours, localPhone } from "@/lib/mission-i18n";
import { officeName } from "@/lib/prompts";
import { previousSearchSubject } from "@/lib/followups";

/** The "Another country / city" chips: free search can't use them (the AI answer handles that case). */
const ANOTHER = /another|autre|آخر|أخرى/i;

/**
 * Free, instant results for a question: matching step-by-step guides, the person's office, and official pages
 * with a snippet. No model call: this is what most people need, and the AI answer is one tap away.
 */

export interface InstantPage { title: string; url: string; domain: string; snippet: string; archived?: string }
export interface InstantGuide { slug: string; title: string; lead: string }
export interface InstantMission {
  name: string; address?: string; phones: string[]; emails: string[]; hours?: string; website?: string; appointments?: string; checked?: string;
}
/** The actual facts, shown first: from our step-by-step guide when one matches, else from the top official pages. */
export interface InstantQuick {
  from: "guide" | "pages";
  slug?: string;
  sections: { title?: string; points: { text: string; sources: number[] }[] }[];
  fee?: { office: string; items: string; payment: string; sources: number[] };
  sources: { n: number; title: string; url: string; domain: string }[];
}

/** Cities that have an Algerian mission: a guide point naming one of them is that office's rule, not a general one. */
const MISSION_CITIES = [...new Set(MISSIONS.map((m) => m.city).filter(Boolean)), "Washington"];

export interface InstantResult {
  quick?: InstantQuick;
  guides: InstantGuide[];
  /** `place` is the wilaya or city in the reader's script when we have it (Arabic names for ar/dz). */
  office?: { place: string; name: string; site?: string; inAlgeria: boolean; fromConnection: boolean };
  mission?: InstantMission;
  pages: InstantPage[];
  /** The procedure depends on where they live and we don't know: one-tap places to narrow the results. */
  askPlace?: { question: string; chips: string[] };
  /** The question is outside Algerian government services: a short refusal with examples, nothing else is shown. */
  refusal?: string;
  /** Why it was refused: for "no-service" and "other-country" (the gate was unsure) the written-answer button stays visible. */
  refusalWhy?: string;
}

/** Topics whose procedure, office, documents and fees depend on where the person lives (same list as /api/ask). */

/** Which guide answers which question topic (topics from lib/detect questionTopics). */
const COMMUNE_TOPICS = new Set(["passport", "cni", "birth_certificate", "civil_status", "driving_vehicle", "legalization", "residence"]);

const GUIDE_TOPICS: Record<string, string[]> = {
  passport: ["passport"],
  "identity-card": ["cni"],
  "birth-12s": ["birth_certificate"],
  "civil-status": ["civil_status"],
  "criminal-record": ["criminal_record"],
  nationality: ["nationality"],
  "consular-registration": ["consular_registration"],
  "national-service": ["national_service"],
  cnas: ["social_security"],
  aadl: ["housing"],
};

const WILAYA_PORTALS = (sourcesJson as { domain: string; category?: string }[])
  .filter((x) => x.category === "wilayas")
  .map((x) => x.domain.replace(/^www\./, "").toLowerCase());

const ABROAD_PORTALS = (sourcesJson as { domain: string; abroad_only?: boolean }[])
  .filter((x) => x.abroad_only)
  .map((x) => x.domain.replace(/^www\./, "").toLowerCase());

const STOP = new Set("the a an of to in for and or my is how do i what where can with on at de la le les des du un une et pour mon ma mes est comment je في من على عن ما كيف واش كيفاش".split(" "));

/** The sentence-ish window of `text` that contains the most query words, about `max` characters. */
export function snippet(text: string, query: string, max = 240): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const words = [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w)))];
  const lower = clean.toLowerCase();
  let bestAt = 0;
  let best = -1;
  for (let at = 0; at < clean.length - max / 2; at += 60) {
    const win = lower.slice(at, at + max);
    const score = words.reduce((n, w) => n + (win.includes(w) ? 1 : 0), 0);
    if (score > best) { best = score; bestAt = at; }
  }
  let start = bestAt;
  if (start > 0) {
    const space = clean.indexOf(" ", start);
    start = space === -1 ? start : space + 1;
  }
  let end = Math.min(clean.length, start + max);
  if (end < clean.length) {
    const space = clean.lastIndexOf(" ", end);
    if (space > start + max / 2) end = space;
  }
  return `${start > 0 ? "… " : ""}${clean.slice(start, end)}${end < clean.length ? " …" : ""}`;
}

/** A wilaya's Arabic name for Arabic and Darija readers ("Oran" → "وهران"); other places as they are. */
function localPlace(post: PostHint, locale: Locale): string {
  if ((locale === "ar" || locale === "dz") && post.inAlgeria) return WILAYAS.find((w) => w.name === post.place)?.ar ?? post.place;
  return post.place;
}

const AMOUNT_TAG = "[amount: confirm with the office]";
const AMOUNT_TAG_TEXT: Record<Locale, string> = {
  en: "[confirm the amount with the office]",
  fr: "[montant à confirmer auprès du bureau]",
  ar: "[المبلغ يؤكَّد لدى المكتب]",
  dz: "[المبلغ تأكدو عليه عند المكتب]",
};
/** Saved pages whose amounts the official sources disagree on carry an English tag; show it in the visitor's language. */
export function localizeAmountTag<T>(value: T, locale: Locale): T {
  if (typeof value === "string") return (value.includes(AMOUNT_TAG) ? value.split(AMOUNT_TAG).join(AMOUNT_TAG_TEXT[locale]) : value) as T;
  if (Array.isArray(value)) return value.map((v) => localizeAmountTag(v, locale)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, localizeAmountTag(v, locale)])) as T;
  return value;
}

export function instantSearch(
  question: string,
  locale: Locale,
  headers?: Headers,
  context = "",
  where: Where | null = null,
  previous = "",
): InstantResult {
  const subject = previousSearchSubject(question, previous);
  const searchText = subject ? `${question} ${subject}` : question;
  const topics = questionTopics(`${context} ${searchText}`);
  // A place named in the question wins over the saved "where do you live?", which wins over the connection.
  // A trip destination or a relative's town isn't where they live (kept when they ask about a consulate there).
  const here = mentionsMission(question) ? question : residenceText(question);
  const askedCountry = detectMultiPostCountry(here);
  // Naming their own country ("I'm in France") keeps the saved city; naming another country replaces it.
  const saved = askedCountry && askedCountry !== whereCountry(where) ? null : where;
  const stated = detectPost(here) ?? missionPostFromText(here) ?? detectPost(context, true) ?? detectPost(previous, true) ?? resolveWhere(saved) ?? detectPost(context) ?? (askedCountry ? null : detectPost(subject));
  const namedCountry = askedCountry ?? detectMultiPostCountry(residenceText(context)) ?? whereCountry(saved) ?? detectMultiPostCountry(residenceText(subject));
  const geo = stated || namedCountry || !headers || !locationDependent(topics, question) ? null : postFromGeo(readGeo(headers));
  const post: PostHint | null = stated ?? geo;
  const country = post ? null : namedCountry;
  const abroad = post ? !post.inAlgeria : Boolean(country);

  // Other countries' consulates are left out once the country is known, also when the person's own mission
  // has no website of its own (Ethiopia): their rules are not this person's.
  // A visa question that says the visitor's nationality: that country's missions' visa rules, not Beijing's.
  const visaCountry = !post && !country && !namedCountry && topics.includes("consular_visa") ? nationalityCountry(searchText) : null;
  const otherMissions = otherMissionHosts(post?.domains ?? null, Boolean(post?.inAlgeria), country ?? namedCountry ?? officeCountry(post) ?? visaCountry);
  const excludeDomains = [...otherMissions, ...(abroad ? WILAYA_PORTALS : []), ...(post?.inAlgeria ? ABROAD_PORTALS : [])];
  // Synonyms across en/fr/ar/Darija (lib/synonyms), so the page's language doesn't have to match the question's.
  const exp = expandQuery(searchText);
  const queries = [...new Set([searchText, exp.query, ...glossaryQueries(`${context} ${searchText}`)].filter(Boolean))];
  if (post && !post.inAlgeria) queries.push(`${searchText} ${post.place}`);
  const corpus = corpusById();
  const findHits = (groups: typeof exp.groups) =>
    searchChunks(queries, 12, { boostDomains: post?.domains ?? [], topics, excludeDomains, excludeAbroadOnly: Boolean(post?.inAlgeria), groups, conceptCount: exp.conceptCount, minCoverage: 0.4 })
      .filter((hit) => coversTopic(searchText, hit.title, corpus.get(hit.docId)?.text ?? hit.text));
  let hits = findHits(exp.groups);
  // A long question in another language may have extra words absent from the official page.
  // Retry with the procedure concepts while keeping the same office restrictions and subject check.
  if (!hits.length && exp.conceptCount > 0 && exp.conceptCount < exp.groups.length) {
    hits = findHits(exp.groups.slice(0, exp.conceptCount));
  }
  // No service in the question at all ("best pizza in Lyon", "help"): a page that only matches the place name is not an
  // answer. Without this the office's pages came back for any question that named the city.
  const placeText = [post?.place, country, namedCountry, where && (where.in === "abroad" ? `${where.country} ${where.city ?? ""}` : where.wilaya)].filter(Boolean).join(" ");
  hits = hits.filter((h) => coversOwnWords(searchText, placeText, h.title, `${h.text} ${corpus.get(h.docId)?.text ?? ""}`));

  const pages: InstantPage[] = [];
  const quickPages: QuickPage[] = [];
  const seen = new Set<string>();
  // The person's own office. In Algeria the place's domains also list a few well-covered wilaya portals as search
  // examples (lib/posts ALGERIA); those help search but are not this person's office (Oran's pages for Algiers).
  const ownDomains = (post?.domains ?? []).map((d) => d.replace(/^www\./, ""));
  const officeHosts = new Set(post?.inAlgeria ? ownDomains.filter((d, i) => i === 0 || !WILAYA_PORTALS.includes(d)) : ownDomains);
  for (const h of hits) {
    if (seen.has(h.docId)) continue;
    seen.add(h.docId);
    const rec = corpus.get(h.docId);
    if (rec) quickPages.push({ title: h.title, url: h.url, domain: h.domain.replace(/^www\./, ""), text: rec.text, office: officeHosts.has(h.domain.replace(/^www\./, "")) });
    pages.push({
      title: h.title,
      url: h.url,
      domain: h.domain.replace(/^www\./, ""),
      snippet: snippet(h.text, `${searchText} ${queries.slice(1).join(" ")}`),
      ...(rec?.extraction === "archived" ? { archived: rec.fetched || "" } : {}),
    });
    if (pages.length >= 6) break;
  }

  // Registering a birth abroad is a civil-status transcription: that guide comes before the 12S copy guide.
  const birthAbroad = BIRTH_REGISTRATION.test(searchText) && !/12\s?(?:s|خ|[اأإ]س)|s12/i.test(searchText);
  const guides: InstantGuide[] = Object.entries(GUIDE_TOPICS)
    .filter(([, ts]) => ts.some((t) => topics.includes(t)))
    .sort(([a], [b]) => (birthAbroad ? Number(b === "civil-status") - Number(a === "civil-status") : 0))
    .map(([slug]) => ({ slug, title: GUIDES[slug].title[locale], lead: GUIDES[slug].lead[locale] }))
    .slice(0, 2);

  // The facts themselves (free): the matching guide's points for this person's office, else the best lines of the pages.
  let quick: InstantQuick | undefined;
  // 1. The person's own office has pages on this: its own rules beat a guide that summarises several consulates.
  // Living in Algeria with a guide that has in-Algeria sections: the guide wins (the Ministry's pages mix rules
  // for residents and for Algerians abroad on one page, in two languages).
  const gslug0 = guides[0]?.slug;
  // Civil status is the exception: its section is a summary, so the wilaya's own page on the event still goes first.
  const guideForAlgeria = Boolean(post?.inAlgeria && gslug0 && GUIDES[gslug0].sections.some((x) => /in-algeria/.test(x.id) && (gslug0 !== "civil-status" || ("leadsIf" in x && x.leadsIf?.test(question)))));
  // With any guide, a national page is not "their office" for a resident in Algeria (a rural-housing decree for an
  // AADL file): only their own wilaya's portal goes before the guide.
  const nationalOnly = (domain: string) => Boolean(post?.inAlgeria && gslug0) && !(domain === ownDomains[0] && WILAYA_PORTALS.includes(domain));
  const officePages = guideForAlgeria ? [] : quickPages.filter((p) => p.office && !nationalOnly(p.domain) && pageOnTopic(searchText, p) && titleNamesQuestion(searchText, p.title));
  // The office's own facts in another language than the reader's: kept in case the guide has nothing for them.
  let officeFallback: InstantQuick | undefined;
  if (officePages.length) {
    // The question's own words first; a question in another language than the pages (Arabic question, English
    // consulate pages) also tries the cross-language synonyms (lib/synonyms), so the office's facts are still found.
    const direct = quickAnswer(searchText, officePages, 6);
    const qa = direct && direct.facts.length >= 2 ? direct : quickAnswer(`${searchText} ${exp.query}`, officePages, 6) ?? direct;
    // Facts in another script than the reader's (French page, Arabic reader) lose to a guide in their language.
    const arabicShare = qa ? (qa.facts.map((f) => f.text).join(" ").match(/[\u0600-\u06FF]/g) ?? []).length / Math.max(1, qa.facts.map((f) => f.text).join(" ").length) : 0;
    // English readers: French page text (most official pages) also loses to a guide in English; the office's own
    // pages stay right below as links. French readers keep the office's own words.
    const factText = qa ? qa.facts.map((f) => f.text).join(" ") : "";
    const frenchShare = (factText.match(/(?<![\p{L}])(le|la|les|des|du|est|pour|aux|une|et|vous|votre)(?![\p{L}])/giu) ?? []).length / Math.max(1, factText.split(/\s+/).length);
    const wrongScript = (locale === "ar" || locale === "dz") ? arabicShare < 0.3 : arabicShare > 0.5 || (locale === "en" && frenchShare > 0.06);
    if (qa && qa.facts.length >= 2) {
      const own: InstantQuick = { from: "pages", sections: [{ points: qa.facts.map((f) => ({ text: f.text, sources: [f.source] })) }], sources: qa.sources };
      if (!(wrongScript && guides.length)) quick = own;
      else officeFallback = own;
    }
  }
  // 2. Else the matching guide (curated, in the reader's language), keeping points that fit their office.
  const gslug = guides[0]?.slug;
  // A local excerpt can list all the steps while omitting the price. Prefer the
  // sourced office fee row for a renewal price question, if the guide has it.
  const asksRenewalFee = gslug === "passport" && (exp.concepts.includes("fees") || /combien (?:co[uû]te|co[uû]tent)/iu.test(searchText))
    && exp.concepts.includes("renewal") && !exp.concepts.includes("lost")
    && !/(?:damag|détérior|deterior|ab[iî]m|تلف|تالف|تقطّ?ع)/iu.test(searchText);
  if ((!quick || asksRenewalFee) && gslug) {
    const officeCity = post?.post.match(/\bin ([^,()]+)/)?.[1]?.trim();
    const ga = guideAnswer(GUIDES[gslug] as never, question, locale, {
      // A country abroad without the city yet ("I live in France") still means the abroad sections.
      inAlgeria: post ? Boolean(post.inAlgeria) : abroad ? false : null,
      officeCities: [officeCity, post?.place].filter((x): x is string => Boolean(x)),
      // Abroad, a point about a wilaya's own office ("Oran's civil-status page…") is a local rule, not theirs.
      otherCities: abroad ? [...MISSION_CITIES, ...WILAYAS.map((w) => w.name)] : MISSION_CITIES,
      // Residents of Algeria are not sent to an abroad-only portal either.
      skipSource: (id) => {
        const domain = (corpus.get(id)?.domain ?? "").replace(/^www\./, "");
        return otherMissions.includes(domain) || Boolean(post?.inAlgeria) && (ABROAD_PORTALS.includes(domain) || isAbroadOnlyPage(corpus.get(id)?.url ?? ""));
      },
    });
    if (ga && (!quick || ga.fee)) {
      quick = {
        from: "guide",
        slug: gslug,
        sections: ga.sections,
        ...(ga.fee ? { fee: ga.fee } : {}),
        sources: ga.sources.map((s) => {
          const r = corpus.get(s.id);
          return { n: s.n, title: r?.title ?? s.id, url: r?.url ?? "", domain: (r?.domain ?? "").replace(/^www\./, "") };
        }).filter((s) => s.url),
      };
    }
  }
  // 2b. The guide had nothing for this person: their own office's facts, even in another language, beat nothing.
  if (!quick && officeFallback) quick = officeFallback;
  const hasOfficeAnswer = quick?.from === "pages";
  const registration = gslug === "consular-registration";
  if (!quick) {
    // 3. Best lines of the top pages. Once the person's office abroad is known, another consulate's page is not
    // quoted here ("the Bordeaux consulate invites residents of its district...", shown to someone in Marseille):
    // each consulate writes for its own district. National pages stay; other consulates still appear as links.
    // Same inside Algeria: another wilaya's portal (Oran's page for someone in Algiers) is not quoted.
    // The hajj office (ONPO) runs registration: with no office known, a consulate's list of its duties is not the steps.
    const notMine = post ? (post.inAlgeria ? new Set(WILAYA_PORTALS) : allMissionHosts()) : topics.includes("hajj") ? allMissionHosts() : null;
    const fallbackPages = notMine ? quickPages.filter((p) => p.office || !notMine.has(p.domain)) : quickPages;
    // A justice page can mention consular cards as ID. It is not a registration procedure.
    const subjectPages = registration
      ? fallbackPages.filter((p) => questionTopics(p.title).includes("consular_registration"))
      : fallbackPages.filter((p) => titleNamesQuestion(searchText, p.title));
    const qa = quickAnswer(searchText, subjectPages);
    if (qa) quick = { from: "pages", sections: [{ points: qa.facts.map((f) => ({ text: f.text, sources: [f.source] })) }], sources: qa.sources };
  }

  let mission: InstantMission | undefined;
  let missionHostsOf = new Set<string>();
  const contactQuestion = isMissionContactQuestion(question);
  const needsRegistrationContact = registration && !hasOfficeAnswer && post;
  if (!post?.inAlgeria && (contactQuestion || needsRegistrationContact)) {
    const m = contactQuestion
      ? matchMissions(question, post?.domains ?? [], 1, context)[0]
      : matchMissions("", [...officeHosts], 1)[0];
    if (m && m.status !== "unverified") {
      missionHostsOf = new Set(missionHosts(m).map((d) => d.replace(/^www\./, "").toLowerCase()));
      mission = {
        name: missionName(m, locale),
        address: m.address || undefined,
        phones: m.phones.map((p) => localPhone(p, locale)),
        emails: m.emails,
        hours: localHours(m.hours, locale) || undefined,
        website: m.website || undefined,
        appointments: m.appointment_url || undefined,
        checked: m.checked || undefined,
      };
    }
  }

  // Hours, address or phone of the office, and the office card is there: it is the answer. Lines from other pages
  // ("stations are open every day", visa-form fields) under it are noise; only the office's own pages stay as links.
  const contactOnly = exp.concepts.every((c) => c === "contact" || c === "appointment" || c === "abroad");
  if (mission && contactQuestion && contactOnly) {
    if (quick?.from === "pages") quick = undefined;
    const mine = pages.filter((p) => officeHosts.has(p.domain) || missionHostsOf.has(p.domain));
    pages.splice(0, pages.length, ...mine);
  }

  const needsContactPlace = contactQuestion && !post && !mission;
  let askPlace: InstantResult["askPlace"];
  if (needsContactPlace || !post && topics.some((t) => LOCATION_FIRST.includes(t))) {
    const c = country ? askCity(country, locale) : askCountry(locale);
    if (c) {
      const q = c.text.match(/\*\*(.+?)\*\*/)?.[1] ?? c.text;
      askPlace = { question: q, chips: c.chips.filter((x) => !ANOTHER.test(x)) };
    }
  }

  // No place at all yet: the guide's points would mix "living in Algeria" and "abroad". Show them once they pick.
  if (needsContactPlace || askPlace && !country) quick = undefined;

  return localizeAmountTag({
    ...(quick ? { quick: { ...quick, sources: quick.sources.map((x) => ({ ...x, url: liveUrl(x.url) })) } } : {}),
    guides,
    ...(askPlace ? { askPlace } : {}),
    // "The commune or daïra in <wilaya>" is the right office for civil-status, ID, passport and vehicle papers only: not
    // for a university, national service, a pension or a business, where it would send the person to the wrong counter.
    ...(post && (!post.inAlgeria || topics.length === 0 || topics.some((t) => COMMUNE_TOPICS.has(t))) ? { office: { place: localPlace(post, locale), name: officeName(post.post, locale), site: post.site, inAlgeria: Boolean(post.inAlgeria), fromConnection: !stated } } : {}),
    ...(mission ? { mission } : {}),
    pages: needsContactPlace ? [] : pages.map((x) => ({ ...x, url: liveUrl(x.url) })),
  }, locale);
}
