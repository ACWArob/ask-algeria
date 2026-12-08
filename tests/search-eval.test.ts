import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("server-only", () => ({}));
const { instantSearch } = await import("@/lib/instant");

type EvalCase = {
  id?: string;
  q: string;
  lang: "en" | "fr" | "ar" | "dz";
  want?: string;
  where?: Parameters<typeof instantSearch>[4];
  geo?: { country: string; region?: string; city?: string };
  forbidUrl?: string;
  wantFacts?: string[];
  wantQuick?: string;
  wantOffice?: string;
  askPlace?: boolean;
};

it.each([
  ["en", "How do I get a 12S birth certificate online?", "In Algeria", "Algerians living abroad", "commune where your birth was registered", "ordinary birth certificate"],
  ["fr", "Comment demander un acte de naissance 12S en ligne ?", "En Algérie", "Algériens résidant à l’étranger", "commune où votre naissance a été enregistrée", "acte de naissance ordinaire"],
  ["ar", "كيف أطلب شهادة الميلاد 12خ عبر الإنترنت؟", "في الجزائر", "المقيمين بالخارج", "البلدية التي سُجّل فيها ميلادك", "شهادة الميلاد العادية"],
  ["dz", "kifach netleb 12S men internet?", "في الدزاير", "ساكنين في الغربة", "البلدية لي تسجّلت فيها زيادتك", "شهادة الميلاد العادية"],
] as const)("explains the domestic 12S route in %s", (locale, question, sectionTitle, onlineAudience, domesticOffice, ordinaryCertificate) => {
  const result = instantSearch(question, locale, new Headers(), "", { in: "dz", wilaya: "Oran" });
  expect(result.office?.inAlgeria).toBe(true);
  const points = result.quick?.sections.find(({ title }) => title === sectionTitle)?.points ?? [];
  expect(points.some(({ text }) =>
    [onlineAudience, domesticOffice, ordinaryCertificate].every((phrase) => text.includes(phrase)),
  )).toBe(true);
});

/** Measure top-three retrieval and check specific wrong-office, guide, and clarification regressions. */
it("finds a relevant official page in the top 3 for at least 95% of the eval questions", () => {
  const cases = JSON.parse(readFileSync("qa/search-eval.json", "utf8")) as EvalCase[];
  const misses: string[] = [];
  const behaviorFailures: string[] = [];
  const t0 = Date.now();
  let ranked = 0;
  let reciprocalRank = 0;
  for (const c of cases) {
    const headers = new Headers();
    if (c.geo) {
      headers.set("x-vercel-ip-country", c.geo.country);
      if (c.geo.region) headers.set("x-vercel-ip-country-region", c.geo.region);
      if (c.geo.city) headers.set("x-vercel-ip-city", encodeURIComponent(c.geo.city));
    }
    const result = instantSearch(c.q, c.lang, headers, "", c.where);
    const label = c.id ?? c.q;
    const top = result.pages.slice(0, 3);
    if (c.want) {
      ranked++;
      const pattern = new RegExp(c.want, "i");
      const rank = top.findIndex((page) => pattern.test(`${page.title} ${page.url}`));
      if (rank === -1) misses.push(`${label} -> ${top.map((page) => page.title.slice(0, 40)).join(" | ") || "(none)"}`);
      else reciprocalRank += 1 / (rank + 1);
      if (c.wantFacts) {
        const numbers = new Set(result.quick?.sources.filter((source) => pattern.test(source.url)).map((source) => source.n));
        const points = result.quick?.sections.flatMap((section) => section.points) ?? [];
        const fee = result.quick?.fee;
        if (fee) points.push({ text: fee.items, sources: fee.sources });
        const facts = points
          .filter((point) => point.sources.some((source) => numbers.has(source)))
          .map((point) => point.text).join(" ");
        if (rank === -1 || !c.wantFacts.every((phrase) => facts.includes(phrase))) {
          behaviorFailures.push(`${label}: expected matching top-three source and cited free answer details`);
        }
      }
    }
    if (c.forbidUrl) {
      const forbidden = new RegExp(c.forbidUrl, "i");
      const pages = [...result.pages, ...(result.quick?.sources ?? [])];
      const found = pages.find((page) => forbidden.test(page.url));
      if (found) behaviorFailures.push(`${label}: unexpected ${found.url}`);
    }
    if (c.wantQuick && result.quick?.slug !== c.wantQuick) behaviorFailures.push(`${label}: expected quick guide ${c.wantQuick}`);
    if (c.wantOffice && !result.office?.name.includes(c.wantOffice)) behaviorFailures.push(`${label}: expected office ${c.wantOffice}`);
    if (c.askPlace && !result.askPlace) behaviorFailures.push(`${label}: expected a place question`);
  }
  const rate = 1 - misses.length / ranked;
  console.log(`search eval: ${ranked - misses.length}/${ranked} in top 3, MRR@3 ${(reciprocalRank / ranked).toFixed(3)}, ${Math.round((Date.now() - t0) / cases.length)} ms/query`);
  if (process.env.SEARCH_EVAL_VERBOSE === "1") for (const miss of misses) console.log(miss);
  expect(behaviorFailures).toEqual([]);
  expect(rate, misses.join("\n")).toBeGreaterThanOrEqual(0.95);
}, 60_000);
