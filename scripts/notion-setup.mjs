#!/usr/bin/env node
/**
 * One-time: creates the "Ask Algeria reports" database in Notion under a page you choose. See NOTION-SETUP.md.
 *
 *   NOTION_TOKEN=... node scripts/notion-setup.mjs <parent-page-url-or-id>
 *
 * The integration must be connected to that page first (page ··· menu → Connections). Prints the database id, which is
 * not a secret: put it in the env file as NOTION_REPORTS_DB. The token is never printed.
 */
import { NOTION_VERSION, SCHEMA } from "./lib/reports-notion.mjs";

const token = process.env.NOTION_TOKEN;
const arg = process.argv[2] ?? "";
const id = /[0-9a-f]{32}/i.exec(arg.replace(/-/g, ""))?.[0];
if (!token) {
  console.error("Set NOTION_TOKEN in the environment.");
  process.exit(1);
}
if (!id) {
  console.error("Usage: node scripts/notion-setup.mjs <parent page URL or id>");
  process.exit(1);
}
const res = await fetch("https://api.notion.com/v1/databases", {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Notion-Version": NOTION_VERSION, "Content-Type": "application/json" },
  body: JSON.stringify({ parent: { type: "page_id", page_id: id }, title: [{ type: "text", text: { content: "Ask Algeria reports" } }], properties: SCHEMA }),
});
const json = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`Notion said HTTP ${res.status} ${json.code ?? ""}: ${json.message ?? ""}`.trim());
  console.error("Check that the integration is connected to the parent page and has Insert/Update/Read content access.");
  process.exit(1);
}
console.log(`Created "Ask Algeria reports".\nNOTION_REPORTS_DB=${json.id.replace(/-/g, "")}`);
