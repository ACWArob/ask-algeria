#!/usr/bin/env node
/**
 * Re-fetch specific pages into data/corpus.json (update a record in place, or add one). For a one-off correction when
 * official pages changed after the last crawl; the weekly refresh does the same for everything else.
 *
 *   node scripts/refresh-records.mjs spec.json [--dry-run]
 *
 * spec.json: [{ "id": "...", "url": "https://…", "title": "…", "topic": "passport", "lang": "fr",
 *               "qualify": true, "offline": true }]  (offline: don't fetch, hide amounts in the stored text)
 * With "qualify", every currency amount in the page text is replaced by "[amount: confirm with the office]": for pages
 * whose own notices disagree about a price, so no unconfirmed figure is quoted. Run `npm run index` afterwards.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "node-html-parser";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "data", "corpus.json");
const specPath = process.argv[2];
const dry = process.argv.includes("--dry-run");
if (!specPath) throw new Error("usage: node scripts/refresh-records.mjs spec.json [--dry-run]");
const spec = JSON.parse(readFileSync(specPath, "utf8"));
const corpus = JSON.parse(readFileSync(file, "utf8"));
const day = new Date().toISOString().slice(0, 10);

const NUM = String.raw`\d{1,3}(?:[ .,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const AMOUNT = new RegExp(String.raw`(?:(?:${NUM})\s?(?:€|euros?|\$\s?CAN|\$\s?CAD|\$\s?CA|CAD\b|\$|USD\b|GBP\b|£)|(?:€|\$|£|CAD\b)\s?(?:${NUM}))`, "gi");

async function textOf(url) {
  const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (ask-algeria record refresh)" }, redirect: "follow", signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const root = parse(await res.text());
  const title = root.querySelector("title")?.text?.trim() ?? "";
  for (const sel of ["script", "style", "nav", "footer", "header", "form", "aside", "noscript", ".menu", "#menu", ".sidebar", ".widget"]) for (const el of root.querySelectorAll(sel)) el.remove();
  const holder = ["article", ".entry-content", "main", "#main", "#content", ".post-content", "body"].map((s) => root.querySelector(s)).find((el) => el && el.text.trim().length > 300) ?? root;
  const text = holder.structuredText.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return { title, text };
}

let changed = 0;
for (const s of spec) {
  try {
    const i = corpus.findIndex((r) => r.id === s.id);
    if (s.offline && i < 0) throw new Error("offline needs an existing record");
    // "offline": keep the stored page text (a site that can't be fetched from here) and only hide its amounts.
    const { title, text } = s.offline && i >= 0 ? { title: corpus[i].title, text: corpus[i].text } : await textOf(s.url ?? corpus[i].url);
    const out = s.qualify ? text.replace(AMOUNT, "[amount: confirm with the office]") : text;
    const rec = i >= 0 ? corpus[i] : { id: s.id, url: s.url, domain: new URL(s.url).hostname, lang: s.lang ?? "fr", topic: s.topic ?? "passport", extraction: "verbatim", title: s.title ?? title };
    const next = { ...rec, ...(s.url ? { url: s.url, domain: new URL(s.url).hostname.replace(/^www\./, "") } : {}), title: s.title ?? rec.title ?? title, text: out, fetched: s.offline ? rec.fetched : day };
    console.log(`${i >= 0 ? "update" : "add   "} ${s.id} (${out.length} chars${s.qualify ? ", amounts hidden" : ""})`);
    if (i >= 0) corpus[i] = next; else corpus.push(next);
    changed++;
  } catch (err) {
    console.error(`SKIP ${s.id}: ${err instanceof Error ? err.message : err}`);
  }
}
if (!dry && changed) {
  writeFileSync(`${file}.tmp`, JSON.stringify(corpus));
  renameSync(`${file}.tmp`, file); // never leave a half-written corpus
}
console.log(`${changed} record(s) ${dry ? "would be " : ""}written`);
