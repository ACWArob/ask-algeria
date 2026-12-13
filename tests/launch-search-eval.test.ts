import { readFileSync, writeFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { instantSearch } from "@/lib/instant";
import { topicGate } from "@/lib/topic-gate";
import { expandQuery } from "@/lib/synonyms";
import { parseWhere } from "@/lib/where";
import { legacyReportQuestion, normalizeQuestion } from "@/lib/answer-cache";
import { planWarmup } from "../scripts/warm-cache.mjs";
import type { Locale } from "@/lib/i18n";

const spelled = new Map([
  ["passport", "pasport"], ["passeport", "passeprot"],
  ["biométrique", "biometrique"], ["شهادة", "شهاده"],
  ["الجنسية", "الجنسيه"], ["unemployment", "unemployement"],
  ["retirement", "retirment"], ["retraite", "retratite"], ["allocation", "allocaton"],
]);

it.skipIf(process.env.LAUNCH_EVAL !== "1")("measures launch questions on local free search and simulates cache reuse", () => {
  const rows: { q: string; lang: Locale; from: string }[] = JSON.parse(readFileSync("qa/launch-questions.json", "utf8"));
  const where = parseWhere({ in: "dz", wilaya: "Oran" });
  const outcomes = rows.map((row) => {
    if (!topicGate(row.q).ok) return { ...row, status: "refused" };
    const result = instantSearch(row.q, row.lang, new Headers(), "", where);
    const { quick, pages } = result;
    const text = quick?.sections.flatMap((section) => section.points.map((point) => point.text)).join(" ") ?? "";
    const concepts = expandQuery(row.q).concepts;
    const fee = concepts.includes("fees");
    const monetaryAmount = /\d[\d ,.]*\s*(?:da\b|dzd\b|€|\$|£|dinars?|euros?|دج|دينار)|[€$£]\s*\d/iu;
    // An explicit fee needs an actual amount. A generic page result or unverified excerpt is not a full result.
    const full = Boolean(quick?.sources.length && (fee ? quick.fee || monetaryAmount.test(text)
      : quick.from === "guide" && quick.sections.some((section) => section.points.length >= 2)));
    return { ...row, status: full ? "coverage-proxy" : quick ? "partial" : pages.length ? "link-only" : "no-result" };
  });
  const tally = Object.fromEntries(["coverage-proxy", "partial", "link-only", "no-result", "refused"].map(
    (status) => [status, outcomes.filter((row) => row.status === status).length],
  ));
  const { list } = planWarmup(rows);
  const oldKeys = new Set(list.map(({ q, lang }) => JSON.stringify([lang, legacyReportQuestion(q)])));
  const newKeys = new Set(list.map(({ q, lang }) => JSON.stringify([lang, normalizeQuestion(q)])));
  let oldHits = 0;
  let newHits = 0;
  for (const { q, lang } of list) {
    const variant = q.replace(/[\p{L}\p{M}]+/gu, (word) => spelled.get(word.toLowerCase()) ?? word);
    if (oldKeys.has(JSON.stringify([lang, legacyReportQuestion(variant)]))) oldHits++;
    if (newKeys.has(JSON.stringify([lang, normalizeQuestion(variant)]))) newHits++;
  }
  process.stdout.write(`${JSON.stringify({ total: rows.length, tally, simulatedRepeats: list.length, oldHits, newHits })}\n`);
  if (process.env.LAUNCH_EVAL_OUTPUT) writeFileSync(process.env.LAUNCH_EVAL_OUTPUT, JSON.stringify(outcomes));
  expect(rows).toHaveLength(1500);
}, 120_000);
