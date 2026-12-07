#!/usr/bin/env node
// Prepare the December 5 crawl for scripts/import-apify.mjs. Use --fetch-lyon to add two
// verified pages missing from the snapshot. The output contains procedure text and official URLs.
import { readFileSync } from "node:fs";
import { htmlToText, isAllowed, parseRobots, USER_AGENT } from "./lib/refresh-core.mjs";

const [, , source, option] = process.argv;
if (!source) throw new Error("Pass the path to the December 5 crawl JSON.");

const root = new URL("../data/sources.json", import.meta.url);
const official = new Set(JSON.parse(readFileSync(root, "utf8")).map((site) => site.domain.replace(/^www\./, "")));
const accepted = (url) => url.protocol === "https:" && !url.username && !url.password &&
  official.has(url.hostname.replace(/^www\./, ""));

const visa = /\/visas\/visa-[\p{L}-]+\/?$/u;
const metzProcedures = /\/les-principales-missions-dun-consulat\/(?:limmatriculation-consulaire|transfert-dossier-consulaire|passeport)\/?$/;
const ministryProcedures = /\/fr\/consular-services\/(?:consular-registration-1(?:\/consular-registration-1)?|file-transfer|passport-first-issuance|passport-renewal|the-national-identity-card|civil-status-1\/(?:birth-certificate-12s|family-record-book|certificate-of-live-protection))\/?$/;
const bodyFooter = /^(?:Lire aussi|Leer también|Read also|Tweet|Copyright\b|Tous droits réservés|Useful links|Liens utiles|Mesure exceptionnelle d[’']entrée en Algérie sans visa)/i;
const wrongOffice = /(?:consulat(?: général)? (?:d[’']algérie )?(?:à|de) lyon|consulat général à lyon|circ[oô]nscription consulaire de lyon)/i;
const metropolitanVisaHosts = /^consulat-(lyon|toulouse|marseille|bobigny|creteil|grenoble|nanterre|nice)-algerie\.fr$/;

function extract(raw) {
  if (!raw?.metadata?.title || typeof raw.text !== "string" || !URL.canParse(raw.loadedUrl)) return null;
  const url = new URL(raw.loadedUrl);
  const host = url.hostname.replace(/^www\./, "");
  if (!accepted(url) || raw.url !== raw.loadedUrl || url.search) return null;
  const isMinistry = host.endsWith(".mfa.gov.dz");
  const allowed = visa.test(url.pathname) && metropolitanVisaHosts.test(host) ||
    host === "consulat-metz-algerie.fr" && metzProcedures.test(url.pathname) ||
    isMinistry && ministryProcedures.test(url.pathname);
  if (!allowed) return null;

  const title = raw.metadata.title.split(/ [|–-] /)[0].trim();
  const lines = raw.text.split("\n").map((line) => line.trim()).filter((line) => line && line !== "-");
  const start = lines.findIndex((line, i) => i > 0 && line.toLowerCase() === title.toLowerCase());
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && bodyFooter.test(line));
  const text = lines.slice(start, end === -1 ? undefined : end).join("\n").replaceAll("&euro;", "€");
  if (text.length < 250 || (isMinistry && wrongOffice.test(text))) return null;
  if (isMinistry && !/\b(?:consulaire|passeport|résidence|délivrance|formulaire|photocopie)\b/i.test(text)) return null;
  return { ...raw, text, metadata: { ...raw.metadata, title, languageCode: "fr" } };
}

const snapshot = JSON.parse(readFileSync(source, "utf8"));
const clean = snapshot.map(extract).filter(Boolean);
if (option === "--fetch-lyon") {
  const lyon = "https://cglyon.mfa.gov.dz";
  const paths = ["/fr/consular-services/passport-renewal", "/fr/consular-services/consular-registration-1"];
  const get = (target) => fetch(target, { redirect: "error", signal: AbortSignal.timeout(15_000), headers: { "User-Agent": USER_AGENT } });
  const robots = await get(lyon + "/robots.txt");
  if (!robots.ok && robots.status !== 404) throw new Error(`Lyon robots.txt: HTTP ${robots.status}`);
  const rules = robots.ok ? parseRobots(await robots.text()) : [];
  for (const path of paths) {
    const url = new URL(path, lyon);
    if (!accepted(url) || !isAllowed(rules, url.href)) throw new Error(`Lyon page refused: ${url}`);
    const response = await get(url);
    if (!response.ok) throw new Error(`Lyon page: HTTP ${response.status}: ${url}`);
    const page = htmlToText(await response.text());
    const title = page.title.split(" | ")[0].trim();
    const lines = page.text.split("\n");
    const start = lines.findIndex((line) => line.trim().toLowerCase() === title.toLowerCase());
    const end = lines.findIndex((line, i) => i > start && bodyFooter.test(line));
    const text = start >= 0 ? lines.slice(start, end === -1 ? undefined : end).join("\n") : "";
    if (text.length < 250) throw new Error(`Lyon page has no procedure text: ${url}`);
    clean.push({ url: url.href, text, metadata: { title, languageCode: "fr" }, crawledAt: new Date().toISOString() });
  }
}
console.log(JSON.stringify(clean, null, 1));
