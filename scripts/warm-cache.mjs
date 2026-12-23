#!/usr/bin/env node
/**
 * Answer-cache warm-up for launch day (LAUNCH-DAY.md). Each question in qa/warmup-questions.json is asked once through
 * /api/ask, so the written answer lands in the shared 24-hour cache (lib/answer-cache.ts) and the visitors who ask the
 * same thing next get it free and instantly.
 *
 *   node scripts/warm-cache.mjs --build                  # (re)write qa/warmup-questions.json: homepage examples + top common questions
 *   node scripts/warm-cache.mjs --list qa/launch-questions.json --dry-run  # local plan; --verbose lists questions
 *   ADMIN_TOKEN=… [SITE_PASSWORD=…] [VERCEL_BYPASS=…] [WARMUP_HEADER=…] node scripts/warm-cache.mjs --base https://www.algeriagov.online --yes
 *
 * PAID: eligible cache misses can generate a written answer (roughly $1 per 1,000 Haiku answers). Run it AFTER the last deploy of the day: the cache key includes the deploy (unless
 * ANSWER_CACHE_ACROSS_DEPLOYS=1), so a redeploy empties it. The admin cookie skips the per-IP limits and the browser
 * check; the daily budget and the busy gate still apply. Location-dependent entries must include a saved office because it affects the cache key.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeQuestion } from "../lib/cache-question.mjs";
import { LOCATION_FIRST, questionTopics } from "../lib/detect.ts";
import { normalizeCorpus } from "../lib/search-core.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_LIST = path.join(root, "data", "warm-questions.json");
const LIST = path.join(root, "qa", "warmup-questions.json");
const arg = (name, d = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? d : (process.argv[i + 1] ?? d);
};
const has = (name) => process.argv.includes(`--${name}`);
const LOCALES = ["en", "fr", "ar", "dz"];

/** Homepage examples (tapped as is, so exact repeats) for every page language, then the most common topics' questions. */
export function buildList(total = 200) {
  const out = [];
  const seen = new Set();
  const add = (q, lang, from) => {
    const k = `${lang}|${q.trim().toLowerCase()}`;
    if (seen.has(k) || out.length >= total) return;
    seen.add(k);
    out.push({ q: q.trim(), lang, from });
  };
  for (const lang of LOCALES) {
    const d = JSON.parse(readFileSync(path.join(root, "lib", "i18n", `${lang}.json`), "utf8"));
    const find = (o, key) => (o && typeof o === "object" ? (o[key] ?? Object.values(o).map((v) => find(v, key)).find(Boolean)) : undefined);
    for (const q of [...(find(d, "exampleList") ?? []), ...(find(d, "exampleMixed") ?? [])]) add(q, lang, "home");
  }
  // Common questions: topics by how often people ask, shortest first within a topic (closest to what people type),
  // no office named (an office makes the cache key specific to it). Round-robin so every big topic is covered.
  const qs = JSON.parse(readFileSync(path.join(root, "qa", "common-questions", "questions.json"), "utf8"));
  const lang = (l) => (l === "darija" ? "dz" : l);
  const byTopic = new Map();
  for (const x of qs) {
    if (x.office_hint || x.q.split(/\s+/).length > 25 || !LOCALES.includes(lang(x.lang))) continue;
    if (!byTopic.has(x.topic)) byTopic.set(x.topic, []);
    byTopic.get(x.topic).push(x);
  }
  const topics = [...byTopic.entries()].sort((a, b) => b[1].length - a[1].length).map(([, v]) => v.sort((a, b) => a.q.length - b.q.length));
  for (let i = 0; out.length < total && topics.some((t) => i < t.length); i++) {
    for (const t of topics) if (t[i]) add(t[i].q, lang(t[i].lang), `common:${t[i].id}`);
  }
  return out;
}

/** @param {{q: string, lang: string, from?: string}[]} rows */
export function planWarmup(rows) {
  const list = [];
  const seen = new Set();
  let duplicates = 0;
  let residenceDependent = 0;
  for (const item of rows) {
    if (typeof item?.q !== "string" || !LOCALES.includes(item.lang) || !item.q.trim()) continue;
    const normalized = normalizeQuestion(item.q);
    const key = JSON.stringify([item.lang, normalized, item.where ?? null]);
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    if (!item.where && ([...questionTopics(item.q), ...questionTopics(normalized)].some((topic) => LOCATION_FIRST.includes(topic) || topic === "consular_visa")
      || /consul(?!t)|consulat|embass|ambass|سفار|قنصل|كونسولا|l[q9]onsoli/iu.test(item.q))) {
      residenceDependent++;
      continue;
    }
    list.push(item);
  }
  return { list, duplicates, residenceDependent };
}

function launchQuestions(total) {
  const corpus = normalizeCorpus(JSON.parse(readFileSync(path.join(root, "data", "corpus.json"), "utf8")));
  const existing = JSON.parse(readFileSync(LIST, "utf8"));
  const fallback = buildList(total);
  const prefixes = { en: "What should I know about", fr: "Que faut-il savoir sur", ar: "ما المعلومات حول" };
  const fromPages = corpus.flatMap(({ id, title, lang, topic }) => {
    if (!topic || !prefixes[lang] || !/^[\p{L}\p{N}]/u.test(title) || title.length < 15 || title.length > 112) return [];
    return [{ q: `${prefixes[lang]} ${title.replace(/[.!؟?]+$/u, "")}${lang === "ar" ? "؟" : "?"}`, lang, from: `indexed-page:${id}` }];
  });
  const seen = new Set();
  const unique = (rows) => rows.filter(({ q, lang }) => {
    const key = JSON.stringify([lang, normalizeQuestion(q)]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const initial = unique([...existing, ...fallback.filter((row) => row.from === "home")]);
  const variants = ["a", "b", "c", "d"].flatMap((part) =>
    JSON.parse(readFileSync(path.join(root, "qa", "common-questions", `variants-${part}.json`), "utf8"))
      .map(({ q, lang }, i) => ({ q, lang: lang === "darija" ? "dz" : lang, from: `local-test:${part}:${i + 1}` }))
      .filter(({ lang }) => LOCALES.includes(lang)),
  );
  const supplemental = unique([...fromPages, ...variants, ...fallback]);
  return [...initial, ...supplemental].slice(0, total);
}

async function login(base, headers) {
  const jar = [];
  const take = (res) => {
    for (const c of res.headers.getSetCookie?.() ?? []) jar.push(c.split(";")[0]);
  };
  if (process.env.SITE_PASSWORD) {
    const r = await fetch(`${base}/api/login`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ password: process.env.SITE_PASSWORD }), redirect: "manual" });
    take(r);
  }
  if (!process.env.ADMIN_TOKEN) throw new Error("ADMIN_TOKEN is required (the admin cookie lets the script past the browser check and per-IP limits)");
  // The site password gate (before public launch) covers /api/admin/login too: send its cookie along.
  const r = await fetch(`${base}/api/admin/login`, { method: "POST", headers: { ...headers, cookie: jar.join("; "), "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: process.env.ADMIN_TOKEN }), redirect: "manual" });
  take(r);
  if (!jar.some((c) => c.startsWith("aa_admin="))) throw new Error(`admin sign-in failed (HTTP ${r.status}, ${r.headers.get("location") ?? ""})`);
  return jar.join("; ");
}

/** One question: "answered" | "paused" | "refused" | "clarify" | "error", and how long it took. */
async function warm(base, headers, item) {
  const t0 = Date.now();
  try {
    let res;
    for (let tries = 0; ; tries++) {
      res = await fetch(`${base}/api/ask`, { method: "POST", redirect: "error", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ question: item.q, lang: item.lang, where: item.where, keepLang: true }) });
      // The per-minute flood guard (20/min per IP outside surge mode): wait it out instead of skipping the question.
      if (res.status !== 429 || res.headers.get("x-vercel-mitigated") || tries >= 3) break;
      await res.text();
      await new Promise((r) => setTimeout(r, (Number(res.headers.get("retry-after")) || 30) * 1000));
    }
    const raw = await res.text();
    if (!res.ok) return { outcome: "error", ms: Date.now() - t0, status: res.status };
    const nl = raw.indexOf("\n");
    const meta = JSON.parse(raw.slice(0, nl));
    const text = raw.slice(nl + 1);
    const outcome = meta.refused ? "refused" : meta.paused || text.includes("\u0000PAUSED") ? "paused" : meta.chips?.length ? "clarify" : text.includes("\u0000ERROR") ? "error" : "answered";
    return { outcome, ms: Date.now() - t0 };
  } catch (e) {
    return { outcome: "error", ms: Date.now() - t0, status: String(e?.message ?? e) };
  }
}

async function main() {
  if (has("build")) {
    const list = buildList(Number(arg("total", 200)));
    writeFileSync(LIST, `${JSON.stringify(list, null, 1)}\n`);
    console.log(`wrote ${list.length} questions to ${path.relative(root, LIST)} (${list.filter((x) => x.from === "home").length} homepage examples)`);
    return;
  }
  if (has("build-launch")) {
    const output = path.resolve(arg("list", path.join(root, "qa", "launch-questions.json")));
    const list = launchQuestions(Number(arg("total", 1500)));
    writeFileSync(output, `${JSON.stringify(list, null, 1)}\n`);
    console.log(`wrote ${list.length} questions to ${path.relative(root, output)}`);
    return;
  }
  const base = (arg("base") ?? "").replace(/\/+$/, "");
  const rows = JSON.parse(readFileSync(path.resolve(arg("list", DEFAULT_LIST)), "utf8"));
  const plan = planWarmup(rows);
  const list = plan.list.slice(0, Number(arg("limit", 1e9)));
  if (!has("yes") || has("dry-run")) {
    if (has("verbose")) for (const x of list) console.log(`${x.lang}\t${x.from}\t${x.q}`);
    console.log(JSON.stringify({
      candidates: rows.length, duplicates: plan.duplicates, residenceDependent: plan.residenceDependent,
      potentiallyPaid: list.length, estimatedUsd: (list.length / 1000).toFixed(2),
    }));
    return;
  }
  if (!base || new URL(base).protocol !== "https:" || new URL(base).username || new URL(base).password) {
    throw new Error("--base must be an HTTPS URL without credentials");
  }
  const headers = process.env.VERCEL_BYPASS ? { "x-vercel-protection-bypass": process.env.VERCEL_BYPASS } : {};
  // Production's Firewall challenges non-browser requests (HTTP 429, x-vercel-mitigated: challenge). A temporary
  // custom rule "header x-aa-warmup equals <secret> → Bypass" lets this script through (LAUNCH-DAY.md).
  if (process.env.WARMUP_HEADER) headers["x-aa-warmup"] = process.env.WARMUP_HEADER;
  headers.cookie = await login(base, headers);
  const concurrency = Math.max(1, Math.min(4, Number(arg("concurrency", 2))));
  const tally = {};
  const times = [];
  let next = 0;
  let stopped = false;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < list.length && !stopped) {
        const item = list[next++];
        const r = await warm(base, headers, item);
        tally[r.outcome] = (tally[r.outcome] ?? 0) + 1;
        times.push(r.ms);
        if (r.outcome === "error" || r.outcome === "paused") console.warn(`${r.outcome}${r.status ? ` (${r.status})` : ""}: [${item.lang}] ${item.q}`);
        if (r.outcome === "paused") stopped = true; // budget, busy or AI off: every worker stops instead of hammering
      }
    }),
  );
  times.sort((a, b) => a - b);
  const p = (q) => times[Math.min(times.length - 1, Math.floor(q * times.length))] ?? 0;
  console.log(JSON.stringify({ sent: times.length, ...tally, p50ms: p(0.5), p95ms: p(0.95) }));
  console.log("Run it a second time: cached answers come back in well under a second (check p50ms).");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
