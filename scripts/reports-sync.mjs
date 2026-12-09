#!/usr/bin/env node
/**
 * Copies "Is this wrong?" reports from the Ask Algeria server to the Notion database, and passes Fixed/Rejected back.
 * Safe to run as often as you like (idempotent by report id). Run by a systemd user timer on the kotrai server
 * every 30 minutes (ops/systemd/), see PIPELINE.md.
 *
 * Environment (an untracked env file, never in the repo):
 *   REPORTS_TOKEN      the export token (same value as REPORTS_TOKEN in Vercel)
 *   NOTION_TOKEN       Notion integration token
 *   NOTION_REPORTS_DB  the database id printed by scripts/notion-setup.mjs
 *   ASK_BASE_URL       optional, default https://www.algeriagov.online
 * None of the three secrets is ever printed or put in a URL.
 */
import { createNotion, syncReports } from "./lib/reports-notion.mjs";

const BASE = (process.env.ASK_BASE_URL || "https://www.algeriagov.online").replace(/\/+$/, "");
const { REPORTS_TOKEN, NOTION_TOKEN, NOTION_REPORTS_DB } = process.env;

function fail(msg) {
  console.error(msg);
  process.exit(1);
}
if (!REPORTS_TOKEN || !NOTION_TOKEN || !NOTION_REPORTS_DB) fail("Set REPORTS_TOKEN, NOTION_TOKEN and NOTION_REPORTS_DB in the environment (see PIPELINE.md).");
if (!/^https:\/\//.test(BASE) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(BASE)) fail("ASK_BASE_URL must be https (or localhost).");

async function server(path, init = {}) {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { Authorization: `Bearer ${REPORTS_TOKEN}`, "Content-Type": "application/json" }, redirect: "error" });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${path}${res.status === 401 ? " (wrong REPORTS_TOKEN, or too many attempts: wait ten minutes)" : res.status === 429 ? " (probably Vercel's bot challenge: add the Firewall bypass rule from PIPELINE.md)" : ""}`);
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`non-JSON answer from ${path} (a bot challenge in front of the site? see PIPELINE.md)`);
  }
}

try {
  const notion = createNotion({ token: NOTION_TOKEN, dbId: NOTION_REPORTS_DB });
  const r = await syncReports({
    notion,
    exportReports: async () => (await server("/api/admin/reports?status=all")).reports,
    markOnServer: async (updates) => {
      await server("/api/admin/reports", { method: "POST", body: JSON.stringify({ updates }) });
    },
  });
  console.log(`[reports-sync] ${new Date().toISOString()} created ${r.created.length}, closed on server ${r.closedOnServer.length}, closed in Notion ${r.closedInNotion.length}, reopened in Notion ${r.reopenedInNotion.length}, failed ${r.failed.length}`);
  for (const f of r.failed) console.error(`[reports-sync] ${f.id}: ${f.error}`);
  if (r.failed.length) process.exit(1);
} catch (err) {
  fail(`[reports-sync] failed: ${err instanceof Error ? err.message : "unknown error"}`);
}
