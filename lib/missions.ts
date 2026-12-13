/**
 * Algeria's diplomatic and consular missions (data/missions.json).
 * Pure module: used by the /embassies page, the US "which consulate" helper and /api/ask.
 */
import raw from "@/data/missions.json";
import { foldText } from "@/lib/fold";
import type { Locale } from "@/lib/i18n";
import { localCity } from "@/lib/mission-i18n";
import { placeKey, type OfficeIndex } from "@/lib/office-finder";
import { LOCATION_FIRST, type PostHint } from "@/lib/posts";

export type MissionType = "Embassy" | "Consulate General" | "Consulate" | "Permanent Mission";
export type MissionStatus = "verified" | "website-only" | "unverified";

export interface Mission {
  id: string;
  country: string;
  country_fr: string;
  country_ar: string;
  city: string;
  type: MissionType | string;
  name_en: string;
  name_fr: string;
  website: string;
  address: string;
  phones: string[];
  emails: string[];
  hours: string;
  jurisdiction: string;
  appointment_url: string;
  source_url: string;
  checked: string;
  status: MissionStatus | string;
  alt_websites?: string[];
  /** Old sites that no longer open: still this post's hosts (their saved pages stay citable), but not listed as its pages. */
  retired_websites?: string[];
  extra_sources?: string[];
  note?: string;
  notes?: string;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);

export const MISSIONS: Mission[] = (Array.isArray(raw) ? (raw as unknown[]) : [])
  .filter((m): m is Record<string, unknown> => !!m && typeof m === "object" && typeof (m as { id?: unknown }).id === "string")
  .map((m) => ({
    id: str(m.id),
    country: str(m.country),
    country_fr: str(m.country_fr) || str(m.country),
    country_ar: str(m.country_ar) || str(m.country),
    city: str(m.city),
    type: str(m.type) || "Embassy",
    name_en: str(m.name_en),
    name_fr: str(m.name_fr) || str(m.name_en),
    website: str(m.website),
    address: str(m.address),
    phones: list(m.phones),
    emails: list(m.emails),
    hours: str(m.hours),
    jurisdiction: str(m.jurisdiction),
    appointment_url: str(m.appointment_url),
    source_url: str(m.source_url),
    checked: str(m.checked),
    status: str(m.status) || "unverified",
    alt_websites: list(m.alt_websites),
    retired_websites: list(m.retired_websites),
    extra_sources: list(m.extra_sources),
    note: str(m.note) || str(m.notes) || undefined,
  }));

export const MISSION_TYPES: MissionType[] = ["Embassy", "Consulate General", "Consulate", "Permanent Mission"];

const AR_TYPE: Record<string, (m: Mission) => string> = {
  Embassy: (m) => `سفارة الجزائر في ${m.country_ar}`,
  "Consulate General": (m) => `القنصلية العامة للجزائر في ${localCity(m.city, "ar")}`,
  Consulate: (m) => `قنصلية الجزائر في ${localCity(m.city, "ar")}`,
  "Permanent Mission": (m) => `البعثة الدائمة للجزائر في ${localCity(m.city, "ar")}`,
};

export function missionName(m: Mission, locale: Locale): string {
  if (locale === "fr") return m.name_fr || m.name_en;
  if (locale === "ar" || locale === "dz") return (AR_TYPE[m.type] ?? AR_TYPE.Embassy)(m);
  return m.name_en || m.name_fr;
}

export function missionCountry(m: Mission, locale: Locale): string {
  if (locale === "fr") return m.country_fr;
  if (locale === "ar" || locale === "dz") return m.country_ar;
  return m.country;
}

/** True when the note says the second phone number may be a fax. */
export const FAX_NOTE = /second number may be a fax/i;
/** Notes useful to a visitor (closures, appointments), as opposed to internal crawl notes. */
export const PUBLIC_NOTE = /(closed|appointment|mobile consular|rendez-vous|fermé)/i;

/** Only http(s) links reach an href. */
export function safeUrl(u: string | null | undefined): string {
  return u && /^https?:\/\//i.test(u) ? u : "";
}

/** Splits "Fax: +20 2 7366659" into a label and a dialable number. */
export function parsePhone(entry: string): { label: string | null; display: string; tel: string | null } {
  const m = /^\s*([^:+\d][^:]*):\s*(.+)$/.exec(entry);
  const label = m ? m[1].trim() : null;
  const display = (m ? m[2] : entry).trim();
  // Only the first number is dialable: "a - b", "a; b" and "a / b" list two numbers.
  const parts = display.split(/\s*(?:;|,|\s[-–]\s|\bor\b|\bou\b|أو)\s*/u)[0].split("/");
  // "+33 1 50 74/75/77" lists several endings, but the slash in "+32 2/537.82.41" is part of the number.
  let first = parts.shift()!;
  while (parts.length && first.replace(/\(0\)|\D/g, "").length < 7) first += parts.shift();
  first = first.trim().replace(/^\(\s*\+/, "+");
  // The trunk 0 in brackets ("+81 (0)3", "+61 (02)") is dropped when dialling from the country code. Italy keeps it.
  if (first.startsWith("+") && !first.startsWith("+39")) first = first.replace(/\(\s*0(\d*)\s*\)/, "$1");
  const digits = first.replace(/(?!^\+)[^\d]/g, "");
  return { label, display, tel: digits.replace(/\D/g, "").length >= 6 ? digits : null };
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

export function missionHosts(m: Mission): string[] {
  return [m.website, ...(m.alt_websites ?? []), ...(m.retired_websites ?? [])].map(hostOf).filter(Boolean);
}

export { foldText };

/* ───────── Chat integration ───────── */

const MISSION_WORD =
  /(embass|consul(?!t)|ambassade|consulat|سفار|قنصل|lqonsoli|l9onsoli|qonsolia|sefara|sifara)/iu;
const CONTACT_WORD =
  /(address|phone|telephone|number|call|email|e-mail|contact|hours|opening|open\b|located|location|where is|where's|how (?:do|can) i (?:reach|get to)|adresse|t[ée]l[ée]phone|num[ée]ro|horaire|heures? d'ouverture|ouvert|joindre|contacter|o[uù] (?:se trouve|est)|courriel|عنوان|العنوان|هاتف|الهاتف|رقم|تيليفون|تلفون|نمرو|أوقات|اوقات|ساعات|توقيت|أين|اين|وين|فين|بريد|إيميل|ايميل|الاتصال|نتصل|اتصل|(?<![\p{L}])win(?![\p{L}])|wach l3onwan|numero|closed|holiday|friday|saturday|sunday|weekend|ferm[ée]|f[ée]ri[ée]|vendredi|samedi|dimanche|محلول|يحل|يسد|مسدود|مفتوح|تفتح|يفتح|مغلق|يغلق|الجمعة|السبت|الأحد|العيد|عطلة|m7loula|ysedou)/iu;

const ADDRESS_CHANGE = /(?<![\p{L}])(?:change (?:of |my |your |the )?address|chang(?:ement d['’]|er (?:mon |l['’])?)adresse|(?:تغيير|تبديل) العنوان)(?![\p{L}])/giu;

const WHICH_WORD = /(which|nearest|closest|quel(?:le)?|le plus proche|la plus proche|أي|اي|أقرب|اقرب|واش من|chkoun|wach men)/iu;

/** French (and common Darija/Arabizi) names of mission cities that differ from the English one. */
const EXONYMS: Record<string, string[]> = {
  London: ["Londres", "Londra", "Lndn"],
  Brussels: ["Bruxelles", "Brussel"],
  Geneva: ["Genève", "Geneve"],
  Bern: ["Berne"],
  Frankfurt: ["Francfort"],
  "The Hague": ["La Haye", "Den Haag"],
  Montreal: ["Montréal"],
  Barcelona: ["Barcelone"],
  Moscow: ["Moscou"],
  Beijing: ["Pékin", "Pekin"],
  Cairo: ["Le Caire"],
  Warsaw: ["Varsovie"],
  Vienna: ["Vienne"],
  Lisbon: ["Lisbonne"],
  Athens: ["Athènes", "Athenes"],
  Riyadh: ["Riyad"],
  Jeddah: ["Djeddah", "Jedda"],
  Copenhagen: ["Copenhague"],
  Dubai: ["Dubaï"],
  Tunis: ["Tounes"],
  "El Kef": ["Le Kef"],
  Seville: ["Séville"],
  Naples: ["Napoli"],
  Milan: ["Milano"],
};

/**
 * A city with an Algerian mission named as where they are ("on holiday in Barcelona", "à Alicante", "في دبي"),
 * for cities the place tables (lib/posts) don't list. Needs a locative before it, so a name used otherwise isn't read
 * as a place. Returns that mission as the person's office.
 */
/** Consulates first: in a city with both, consular services are the consulate's. Permanent missions last. */
const RANK: Record<string, number> = { "Consulate General": 0, Consulate: 1, Embassy: 2, "Permanent Mission": 3 };
let byService: Mission[] | null = null;

export function missionPostFromText(text: string): PostHint | null {
  byService ??= [...MISSIONS].sort((a, b) => (RANK[a.type] ?? 9) - (RANK[b.type] ?? 9));
  for (const m of byService) {
    const names = [m.city, ...(EXONYMS[m.city] ?? []), localCity(m.city, "ar")].filter((x, i, a) => x && x.length > 2 && a.indexOf(x) === i);
    for (const n of names) {
      const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`(?:^|[\\s,(])(?:in|at|à|a|au|en|near|from|de|fi|f|في|ب)\\s+${esc}(?![\\p{L}])|(?:^|\\s)(?:في|ب)${esc}(?![\\p{L}])`, "iu").test(text)) {
        const site = m.website || undefined;
        return { place: m.city, post: m.name_en, site, domains: missionHosts(m) };
      }
    }
  }
  return null;
}

/** Lookup tables for the "Which consulate covers me?" box (lib/office-finder.ts). */
export function officeIndex(locale: Locale): OfficeIndex {
  const index: OfficeIndex = { hosts: {}, cities: {}, countries: {} };
  const view = (m: Mission) => ({ id: m.id, post: missionName(m, locale), country: m.country });
  for (const m of MISSIONS) {
    for (const h of [...missionHosts(m), `${m.id}.mfa.gov.dz`]) index.hosts[h] ??= view(m);
  }
  // Consulates first: in a city with both an embassy and a consulate, consular services are the consulate's.
  const offices = MISSIONS.filter((m) => m.type !== "Permanent Mission").sort((a, b) => (RANK[a.type] ?? 9) - (RANK[b.type] ?? 9));
  for (const m of offices) {
    const french = /Algérie (?:à|au) (.+)$/.exec(m.name_fr)?.[1] ?? "";
    // "Washington" alone is also a state, and "عمان" is both Oman and Amman: leave those to the list below.
    const names = m.city === "Washington, D.C." ? [m.city, "Washington DC", localCity(m.city, "ar")] : [m.city, french, ...(EXONYMS[m.city] ?? []), localCity(m.city, "ar")];
    for (const key of names.map(placeKey)) if (key.length > 2 && key !== "عمان") index.cities[key] ??= view(m);
  }
  for (const m of offices) {
    const oneCity = new Set(offices.filter((x) => x.country === m.country).map((x) => x.city)).size === 1;
    for (const key of [m.country, m.country_fr, m.country_ar].map(placeKey)) index.countries[key] ??= oneCity ? view(m) : null;
  }
  return index;
}

const NATIONALITIES: [RegExp, string][] = [
  [/british|britannique|بريطاني|english citizen|uk citizen|uk passport/i, "United Kingdom"],
  [/(?<![\p{L}])(?:french|fran[cç]ais|fran[cç]aise|فرنسي)(?![\p{L}])/iu, "France"],
  [/(?<![\p{L}])(?:american|am[ée]ricain|أمريكي|امريكي|us citizen|us passport)(?![\p{L}])/iu, "United States"],
  [/canadian|canadien|كندي/i, "Canada"],
  [/german|allemand|ألماني|الماني/i, "Germany"],
  [/spanish|espagnol|إسباني|اسباني/i, "Spain"],
  [/italian|italien|إيطالي|ايطالي/i, "Italy"],
  [/belgian|belge|بلجيكي/i, "Belgium"],
  [/swiss|suisse|سويسري/i, "Switzerland"],
  [/dutch|n[ée]erlandais|هولندي/i, "Netherlands"],
  [/chinese|chinois|صيني/i, "China"],
  [/turkish|turc|تركي/i, "Turkey"],
  [/norwegian|norv[ée]gien|نرويجي/i, "Norway"],
  [/swedish|su[ée]dois|سويدي/i, "Sweden"],
  [/japanese|japonais|ياباني/i, "Japan"],
  [/russian|russe|روسي/i, "Russia"],
  [/portuguese|portugais|برتغالي/i, "Portugal"],
  [/irish|irlandais|إيرلندي|ايرلندي/i, "Ireland"],
  [/australian|australien|أسترالي|استرالي/i, "Australia"],
];
/** A visitor's stated nationality ("British citizens need a visa?"): the country whose Algerian missions apply. */
export function nationalityCountry(text: string): string | null {
  for (const [re, c] of NATIONALITIES) if (re.test(text) && MISSIONS.some((m) => m.country === c)) return c;
  return null;
}

/** The question mentions an embassy/consulate at all ("the embassy in Washington", "القنصلية"). */
export function mentionsMission(text: string): boolean {
  return MISSION_WORD.test(text);
}

/** Question is about finding or contacting an embassy/consulate (address, phone, hours, where it is, which one). */
export function isMissionContactQuestion(text: string): boolean {
  return MISSION_WORD.test(text) && (CONTACT_WORD.test(text.replace(ADDRESS_CHANGE, " ")) || WHICH_WORD.test(text));
}

const wordRe = (w: string) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu");

/**
 * Missions relevant to the question: the office from lib/posts (by host), else city then country names.
 * At most `limit`, best match first.
 */
// Names that are also everyday words ("a nice summary", "Jordan needs…", Arabic مالي = "my money"):
// only count them after a locative ("in Nice", "à Nice", "في مالي").
const AMBIGUOUS = new Set(["nice", "chad", "jordan", "mali", "مالي", "georgia", "lima", "gao", "kef"]);
// Checked on the unfolded text so "à Nice" counts but "a nice summary" doesn't.
const LOCATIVE = "(?:in|at|to|near|from|of|for|à|au|aux|en|de|du|des|d'|في|f|fi|fel)\\s+(?:the\\s+|la\\s+|le\\s+|l'|ال)?";
/** Does place name `w` (folded) occur in the question? `t` is folded text, `raw` the lowercased original. */
function placeIn(w: string, t: string, raw: string): boolean {
  if (!AMBIGUOUS.has(w)) return wordRe(w).test(t) || wordRe(`ال${w}`).test(t);
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${LOCATIVE}${esc}(?![\\p{L}\\p{N}])`, "iu").test(raw);
}

/**
 * The city under its French or Arabic name. Only right after "in" or the word for a consulate, because several are
 * everyday words ("مسقط رأسي" = my birthplace, "ليل" = night). `t` is folded text.
 */
function localCityIn(m: Mission, t: string): boolean {
  const names = [/Algérie (?:à|au) (.+)$/.exec(m.name_fr)?.[1] ?? "", localCity(m.city, "ar")].map(foldText).filter((n) => n.length >= 3 && n !== "nice");
  return names.some((n) => {
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const before = "(?:(?:^|\\s)(?:in|at|à|a|au|en|de|في|fi|f)\\s+|(?:^|\\s)ب|(?:consulat|consulate|ambassade|embassy|قنصليه|سفاره)\\s+)";
    return new RegExp(`${before}${esc}(?![\\p{L}])(?!\\s+ر[اأ]س)`, "iu").test(t);
  });
}

function matchByPlace(text: string): Mission[] {
  const t = foldText(text);
  const raw = text.toLowerCase();
  const out: Mission[] = [];
  for (const m of MISSIONS) {
    const city = foldText(m.city.replace(/,.*$/, ""));
    if (((city.length >= 3 && placeIn(city, t, raw)) || localCityIn(m, t)) && !out.includes(m)) out.push(m);
  }
  if (out.length) return out;
  // Country names: keep the longest match so "Democratic Republic of the Congo" doesn't also pull in "Republic of the Congo".
  const hits: { m: Mission; name: string }[] = [];
  for (const m of MISSIONS) {
    const names = [m.country, m.country_fr, m.country_ar].map(foldText).filter((n) => n.length >= 3);
    const hit = names.filter((n) => placeIn(n, t, raw)).sort((a, b) => b.length - a.length)[0];
    if (hit) hits.push({ m, name: hit });
  }
  const kept = hits.filter((h) => !hits.some((o) => o.name !== h.name && o.name.length > h.name.length && o.name.includes(h.name)));
  // Prefer the embassy, then consulates, for a country-level question.
  return kept
    .map((h) => h.m)
    .sort((a, b) => MISSION_TYPES.indexOf(a.type as MissionType) - MISSION_TYPES.indexOf(b.type as MissionType));
}

/**
 * Missions relevant to the question: the office from lib/posts (by host), else city then country names
 * in the question, else in the earlier conversation (`context`). At most `limit`, best match first.
 */
export function matchMissions(text: string, postDomains: string[] = [], limit = 3, context = ""): Mission[] {
  const out: Mission[] = [];
  if (postDomains.length) {
    // In the post's own order: French consulates also list the embassy's site, and the person's office comes first.
    for (const d of postDomains.map((x) => x.replace(/^www\./, "").toLowerCase())) {
      for (const m of MISSIONS) if ((missionHosts(m).includes(d) || d === `${m.id}.mfa.gov.dz`) && !out.includes(m)) out.push(m);
    }
  }
  let byPlace = matchByPlace(text);
  if (!byPlace.length && !out.length && context) byPlace = matchByPlace(context);
  for (const m of byPlace) if (!out.includes(m)) out.push(m);
  return out.slice(0, limit);
}

/** Plain-text block given to the model as a citable source. Only known fields. */
export function missionExcerpt(m: Mission): string {
  const lines = [`${m.name_en} (${m.type}), ${m.city}, ${m.country}.`];
  if (m.address) lines.push(`Address: ${m.address}`);
  if (m.phones.length) lines.push(`Phone: ${m.phones.join("; ")}`);
  if (m.note && FAX_NOTE.test(m.note)) lines.push("Note: phone numbers are unlabelled on the official page; the second number may be a fax.");
  else if (m.note && PUBLIC_NOTE.test(m.note)) lines.push(`Note: ${m.note}`);
  if (m.emails.length) lines.push(`Email: ${m.emails.join("; ")}`);
  if (m.hours) lines.push(`Opening hours: ${m.hours}`);
  if (m.jurisdiction) lines.push(`Jurisdiction: ${m.jurisdiction}`);
  if (m.appointment_url) lines.push(`Appointments: ${m.appointment_url}`);
  if (m.website) lines.push(`Website: ${m.website}`);
  if (m.status === "unverified") lines.push("Contact details for this mission have not been verified; refer the reader to https://www.mfa.gov.dz.");
  else if (m.status === "website-only") lines.push("Only the official website is known; address, phone and hours are not listed here.");
  if (m.checked) lines.push(`(Details checked ${m.checked}.)`);
  return lines.join("\n");
}

/**
 * Consulate/embassy sites that must not answer for this person: missions in other countries than theirs
 * (a US fee or postal rule is wrong in France), or every mission when they live in Algeria.
 * The Ministry's own pages (mfa.gov.dz root) stay allowed.
 */
export function foreignMissionHosts(postDomains: string[], inAlgeria = false): string[] {
  const want = new Set(postDomains.map((d) => d.replace(/^www\./, "").toLowerCase()));
  const mine = MISSIONS.find((m) => missionHosts(m).some((h) => want.has(h)) || want.has(`${m.id}.mfa.gov.dz`));
  if (!mine && !inAlgeria) return [];
  const keep = new Set(inAlgeria ? [] : MISSIONS.filter((m) => m.country === mine!.country).flatMap(missionHosts));
  for (const d of want) keep.add(d);
  return [...new Set(MISSIONS.flatMap(missionHosts))].filter((h) => !keep.has(h) && h !== "mfa.gov.dz");
}

/** Every embassy/consulate host (the Ministry's own mfa.gov.dz root excepted). */
export function allMissionHosts(): Set<string> {
  return new Set(MISSIONS.flatMap(missionHosts).filter((h) => h !== "mfa.gov.dz"));
}

/**
 * Mission hosts to leave out of search for this person: other countries' consulates. Falls back to the country
 * when the person's own office has no website of its own (Ethiopia), so London / Milan rules don't fill the gap.
 */
export function otherMissionHosts(postDomains: string[] | null, inAlgeria: boolean, country: string | null): string[] {
  const foreign = postDomains ? foreignMissionHosts(postDomains, inAlgeria) : [];
  if (foreign.length) return foreign;
  return country && !inAlgeria ? foreignMissionHostsForCountry(country) : [];
}

/** The office's country, from its mission record: a mission without a website can't be told by its hosts. */
export function officeCountry(office: { post: string } | null): string | null {
  return (office && MISSIONS.find((m) => m.name_en === office.post)?.country) || null;
}

let allHosts: Set<string> | null = null;
/** Is this host an embassy/consulate site (any country)? */
export function isMissionHost(host: string): boolean {
  allHosts ??= new Set(MISSIONS.flatMap(missionHosts).filter((h) => h !== "mfa.gov.dz"));
  return allHosts.has(host.replace(/^www\./, "").toLowerCase());
}

/** Same as foreignMissionHosts, for a country named without a city ("France", "the United States"). */
export function foreignMissionHostsForCountry(country: string): string[] {
  const c = country.replace(/^the /, "");
  const own = MISSIONS.filter((m) => m.country === c);
  if (!own.length) return [];
  // A country whose mission has no website still excludes every other country's (keep is then empty).
  const keep = new Set(own.flatMap(missionHosts));
  return [...new Set(MISSIONS.flatMap(missionHosts))].filter((h) => !keep.has(h) && h !== "mfa.gov.dz");
}

/**
 * May the connection's approximate location stand in for where the person lives? Only when the answer depends on
 * the office (procedures above, visas, "where is the consulate"). A stolen SIM or a divorce question is not
 * answered "for Boulder, Colorado".
 */
export function locationDependent(topics: string[], question: string): boolean {
  return topics.some((t) => LOCATION_FIRST.includes(t) || t === "consular_visa") || isMissionContactQuestion(question);
}

