import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { GUIDES } from "@/lib/guides";
import { getDict, LOCALES } from "@/lib/i18n";
import { EXTRA } from "@/lib/i18n-extra";
import { isOfficialUrl } from "@/lib/official-hosts";
import { packetFiles } from "@/lib/packet-html";
import { buildPacket, emptyDetails, LETTER_LANGS, PROCEDURES, type LetterLang, type Packet, type PacketInput, type PrepareProcedure, type PrepareSituation } from "@/lib/prepare";
const { prepareProcedures } = await import("@/lib/prepare-data");
const { corpusById } = await import("@/lib/corpus");

/** Builds the packet exactly as components/PrepareClient.tsx does, for one UI language and one letter language. */
function packetFor(locale: (typeof LOCALES)[number], proc: PrepareProcedure, s: PrepareSituation, letterLang: LetterLang = "fr", extra: Partial<PacketInput> = {}): Packet {
  const dict = getDict(locale);
  const t = dict.prepare;
  return buildPacket({
    procedure: proc,
    situation: s,
    details: emptyDetails(),
    uiLang: locale === "dz" ? "arq" : locale,
    uiDir: locale === "ar" || locale === "dz" ? "rtl" : "ltr",
    text: {
      brand: dict.brand.name, independent: dict.strip.independent, notOfficial: t.notOfficial, prepared: t.prepared, docs: t.docs,
      checklistIntro: t.checklistIntro, mine: t.mine, sources: t.sources, otherOffices: t.otherOffices, detailsIntro: t.detailsIntro,
      linksIntro: t.linksIntro, fields: t.fields, extras: EXTRA[locale].prepareExtras,
    },
    letterLang,
    letter: getDict(letterLang).prepare.letter,
    formLabels: { fr: getDict("fr").prepare.fields, ar: getDict("ar").prepare.fields },
    today: new Date(2026, 11, 6),
    formatDate: (d) => d.toISOString().slice(0, 10),
    place: s.place === "any" ? undefined : s.place,
    ...extra,
  });
}

describe("the printed checklist matches the service guide and the right office", () => {
  const consulates = new Set(["consulate", "online"]);
  const algeria = new Set(["apc", "court", "online"]);

  it("a situation's office fits where the person lives", () => {
    for (const p of PROCEDURES)
      for (const s of p.situations) {
        if (s.place === "algeria") expect(algeria.has(s.office), `${p.slug}/${s.id}`).toBe(true);
        else if (s.place === "abroad") expect(consulates.has(s.office), `${p.slug}/${s.id}`).toBe(true);
      }
  });

  for (const locale of LOCALES) {
    it(`${locale}: every checklist point is the guide's own text for that situation, none is missing or invented`, () => {
      for (const proc of prepareProcedures(locale)) {
        const cfg = PROCEDURES.find((x) => x.slug === proc.slug)!;
        const G = GUIDES[proc.slug];
        for (const s of proc.situations) {
          const sc = cfg.situations.find((x) => x.id === s.id)!;
          const wanted = [...new Set([...cfg.base, ...sc.sections])].flatMap((id) => G.sections.find((x) => x.id === id)!.points.map((pt) => pt.text[locale]));
          const pk = packetFor(locale, proc, s);
          const cl = pk.docs.find((d) => d.kind === "checklist");
          if (cl?.kind !== "checklist") throw new Error("no checklist");
          const printed = [...cl.groups.flatMap((g) => g.items.map((i) => i.text)), ...(cl.others?.items.map((i) => i.text) ?? [])];
          // Everything printed is guide text.
          for (const text of printed) expect(wanted, `${locale} ${proc.slug}/${s.id} invented point: ${text.slice(0, 60)}`).toContain(text);
          // Nothing the guide lists for this situation is dropped (in Algeria, a consulate's rule is dropped on purpose).
          if (s.place !== "algeria") for (const text of wanted) expect(printed, `${locale} ${proc.slug}/${s.id} lost: ${text.slice(0, 60)}`).toContain(text);
          expect(printed.length, `${locale} ${proc.slug}/${s.id} has items`).toBeGreaterThan(0);
        }
      }
    });
  }

  it("every citation number points at a source that is printed, and every printed source is cited, on an official page", () => {
    for (const locale of LOCALES)
      for (const proc of prepareProcedures(locale))
        for (const s of proc.situations) {
          const cl = packetFor(locale, proc, s).docs.find((d) => d.kind === "checklist");
          if (cl?.kind !== "checklist") throw new Error("no checklist");
          const have = new Set(cl.sources.map((x) => x.n));
          const used = new Set([...cl.groups.flatMap((g) => g.items.flatMap((i) => i.nums)), ...(cl.others?.items.flatMap((i) => i.nums) ?? [])]);
          for (const n of used) expect(have.has(n), `${locale} ${proc.slug}/${s.id}: [${n}] has no source`).toBe(true);
          for (const src of cl.sources) {
            expect(used.has(src.n), `${locale} ${proc.slug}/${s.id}: source ${src.n} never cited`).toBe(true);
            expect(isOfficialUrl(src.url), `${proc.slug}/${s.id}: ${src.url}`).toBe(true);
          }
        }
  });

  it("official forms and portals are the guide's own, on official hosts, over http(s)", () => {
    for (const locale of LOCALES)
      for (const proc of prepareProcedures(locale)) {
        const G = GUIDES[proc.slug];
        const links = packetFor(locale, proc, proc.situations[0]).docs.find((d) => d.kind === "links");
        if (links?.kind !== "links") throw new Error("no links");
        expect(links.links.map((l) => l.url)).toEqual(G.portals.map((p) => p.url));
        for (const l of links.links) {
          expect(l.url, proc.slug).toMatch(/^https?:\/\//);
          expect(isOfficialUrl(l.url), `${proc.slug}: ${l.url}`).toBe(true);
        }
      }
  });

  it("fees and amounts in a point appear in a page that point cites", () => {
    const corpus = corpusById();
    const squash = (s: string) => s.replace(/(?<=\d)[\s .,](?=\d{3}(?!\d))/g, "").replace(/(?<=\d)[.,]00(?!\d)/g, "");
    const money = /(?:[€$£]\s?(\d[\d\s.,]*)|(\d[\d\s.,]*)\s?(?:€|\$|£|EUR|USD|GBP|DZD|DA\b|euros?|dollars?|dinars?|livres?|pounds?))/gi;
    const bad: string[] = [];
    let checked = 0;
    for (const G of Object.entries(GUIDES))
      for (const sec of G[1].sections)
        for (const pt of sec.points) {
          const hay = squash(pt.cites.map((c) => corpus.get(c)?.text ?? "").join(" \n "));
          for (const m of pt.text.en.matchAll(money)) {
            const n = squash((m[1] ?? m[2]).trim().replace(/[.,]$/, ""));
            if (n) checked++;
            if (n && !hay.includes(n)) bad.push(`${G[0]}/${sec.id}: ${m[0].trim()} not in cited pages (${pt.text.en.slice(0, 70)})`);
          }
        }
    expect(checked, "the amount pattern still finds fees").toBeGreaterThan(10);
    expect(bad).toEqual([]);
  });
});

describe("standalone files print without cutting anything off", () => {
  it("long unbroken words wrap, the details table keeps to the page, rows and list items stay whole", async () => {
    const { docHtml } = await import("@/lib/packet-html");
    const proc = prepareProcedures("en")[0];
    const pk = packetFor("en", proc, proc.situations[0]);
    const html = docHtml(pk, pk.docs[0]);
    expect(html).toContain("overflow-wrap:anywhere");
    expect(html).toContain("table-layout:fixed");
    expect(html).toMatch(/@media print\{[^}]*\}[^@]*li,tr\{break-inside:avoid/);
  });
});

describe("someone living in Algeria has no consular registration number in the packet", () => {
  it("the details sheet has no such row and the letter ignores a number left over from an earlier choice", () => {
    for (const locale of LOCALES)
      for (const proc of prepareProcedures(locale))
        for (const s of proc.situations.filter((x) => x.place === "algeria")) {
          const base = packetFor(locale, proc, s);
          const withNo = buildPacket({
            procedure: proc, situation: s, details: { ...emptyDetails(), consularNo: "PAR-2019-004521", lastName: "Benali" }, uiLang: locale, uiDir: "ltr",
            text: { brand: "", independent: "", notOfficial: "", prepared: "{date}", docs: getDict(locale).prepare.docs, checklistIntro: "", mine: "", sources: "", detailsIntro: "", linksIntro: "", fields: getDict(locale).prepare.fields },
            letterLang: "fr", letter: getDict("fr").prepare.letter, formLabels: { fr: getDict("fr").prepare.fields, ar: getDict("ar").prepare.fields },
            today: new Date(2026, 11, 6), formatDate: (d) => d.toISOString().slice(0, 10), place: "algeria",
          });
          for (const pk of [base, withNo]) {
            const det = pk.docs.find((d) => d.kind === "details");
            if (det?.kind !== "details") throw new Error("no details");
            expect(det.rows.length, `${locale} ${s.id}`).toBe(13);
          }
          expect(JSON.stringify(withNo.docs), `${locale} ${s.id}`).not.toContain("PAR-2019-004521");
        }
  });
});

describe("the ZIP checklist file", () => {
  it("numbers its sources like its citations, even when some sources are left out", () => {
    // Find a case where the person's place leaves some of the situation's sources out (gaps in the numbering).
    for (const proc of prepareProcedures("en")) {
      for (const s of proc.situations) {
        for (const place of ["abroad", "algeria"] as const) {
          const pk = packetFor("en", proc, { ...s, place });
          const cl = pk.docs[0];
          if (cl.kind !== "checklist" || cl.sources.length >= s.sources.length) continue;
          const html = String(packetFiles(pk)[0].data);
          const printed = [...html.matchAll(/<li value="(\d+)"><a /g)].map((m) => Number(m[1]));
          expect(printed).toEqual(cl.sources.map((x) => x.n));
          return;
        }
      }
    }
    throw new Error("no situation leaves a source out any more: this check has nothing to test");
  });
});

describe("the packet and what the person already told us", () => {
  const passport = () => prepareProcedures("en").find((p) => p.slug === "passport")!;
  const renewal = () => passport().situations.find((s) => s.id === "passport-renewal")!;
  const mine = (pk: Packet) => (pk.docs[0].kind === "checklist" ? pk.docs[0].groups.flatMap((g) => g.items).filter((i) => i.mine) : []);

  it("a consulate saved on the home page marks its rules as yours until another office is typed", () => {
    expect(mine(packetFor("en", passport(), renewal()))).toHaveLength(0);
    const saved = mine(packetFor("en", passport(), renewal(), "fr", { savedCity: "London" }));
    expect(saved.length).toBeGreaterThan(0);
    for (const i of saved) expect(i.text).toMatch(/London/);
    const typed = mine(packetFor("en", passport(), renewal(), "fr", { savedCity: "London", details: { ...emptyDetails(), office: "Consulate of Algeria in Lyon" } }));
    for (const i of typed) expect(i.text).not.toMatch(/London/);
  });
});

it("an impossible birth date is left blank in the letter and the details sheet", () => {
  const proc = prepareProcedures("en").find((p) => p.slug === "passport")!;
  const s = proc.situations.find((x) => x.id === "passport-renewal")!;
  const pk = packetFor("en", proc, s, "fr", { details: { ...emptyDetails(), birthDate: "2031-05-04" } });
  expect(JSON.stringify(pk)).not.toContain("2031");
});
