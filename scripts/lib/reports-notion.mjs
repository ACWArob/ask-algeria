/**
 * "Is this wrong?" reports <-> a Notion database. Used by scripts/reports-sync.mjs (the kotrai server's timer),
 * scripts/reports-notion.mjs (the triage agents) and scripts/notion-setup.mjs. No dependencies: plain fetch, so the
 * Notion API can be replaced by a fake in tests. See PIPELINE.md.
 *
 * Idempotent by report id: the "Report ID" column is the key. A report is created in Notion once, however many
 * machines or runs see it. Claims (below) keep two machines from fixing the same report.
 * Everything in a row that came from a visitor is untrusted text.
 */

export const NOTION_VERSION = "2022-06-28";
export const STATUSES = ["Open", "Fixed", "Rejected"];

const opt = (names) => ({ select: { options: names.map((name) => ({ name })) } });
/** The database schema (scripts/notion-setup.mjs creates it; `reportToProperties` fills it). */
export const SCHEMA = {
  Name: { title: {} },
  "Report ID": { rich_text: {} },
  Status: opt(STATUSES),
  Reason: opt(["wrong_info", "outdated", "wrong_office", "not_answered", "wrong_language", "other"]),
  Language: opt(["en", "fr", "ar", "dz"]),
  Question: { rich_text: {} },
  "Answer excerpt": { rich_text: {} },
  "Visitor comment": { rich_text: {} },
  Sources: { rich_text: {} },
  Place: { rich_text: {} },
  Version: { rich_text: {} },
  Link: { url: {} },
  "Reported at": { date: {} },
  Note: { rich_text: {} },
  "Claimed by": { rich_text: {} },
  "Claimed at": { date: {} },
};

const rt = (s, max = 1900) => {
  const t = String(s ?? "").slice(0, max);
  return t ? [{ type: "text", text: { content: t } }] : [];
};
const text = (prop) => (prop?.rich_text ?? []).map((t) => t.plain_text ?? t.text?.content ?? "").join("");
const sel = (prop) => prop?.select?.name ?? "";
const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** A server report (see lib/reports.ts) as Notion page properties. */
export function reportToProperties(r) {
  const props = {
    Name: { title: rt(r.question || r.id, 100) },
    "Report ID": { rich_text: rt(r.id) },
    Status: { select: { name: capital(r.status) || "Open" } },
    Reason: { select: { name: r.reason || "other" } },
    Question: { rich_text: rt(r.question) },
    "Answer excerpt": { rich_text: rt(r.answer, 1500) },
    "Visitor comment": { rich_text: rt(r.text) },
    Sources: { rich_text: rt((r.sources ?? []).map((s) => `${s.title ? `${s.title} — ` : ""}${s.url}`).join("\n")) },
    Place: { rich_text: rt(r.place) },
    Version: { rich_text: rt(r.version) },
    "Reported at": { date: { start: r.at } },
    Note: { rich_text: rt(r.note, 1000) },
  };
  if (r.lang) props.Language = { select: { name: r.lang } };
  if (r.link) props.Link = { url: r.link };
  return props;
}

/** A Notion page as a plain row. */
export function parseRow(page) {
  const p = page.properties ?? {};
  return {
    pageId: page.id,
    editedAt: page.last_edited_time ?? "",
    reportId: text(p["Report ID"]),
    status: sel(p.Status),
    reason: sel(p.Reason),
    language: sel(p.Language),
    question: text(p.Question),
    answer: text(p["Answer excerpt"]),
    comment: text(p["Visitor comment"]),
    sources: text(p.Sources),
    place: text(p.Place),
    version: text(p.Version),
    link: p.Link?.url ?? "",
    reportedAt: p["Reported at"]?.date?.start ?? "",
    note: text(p.Note),
    claimedBy: text(p["Claimed by"]),
    claimedAt: p["Claimed at"]?.date?.start ?? "",
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A small Notion client for one database. Errors never include the token. */
export function createNotion({ token, dbId, fetch: fetchImpl = globalThis.fetch }) {
  if (!token || !dbId) throw new Error("NOTION_TOKEN and NOTION_REPORTS_DB are required");
  async function request(method, path, body) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetchImpl(`https://api.notion.com${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Notion-Version": NOTION_VERSION, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 429 && attempt < 3) {
        await sleep(Number(res.headers.get("retry-after") ?? 1) * 1000);
        continue;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`Notion ${method} ${path.replace(/[0-9a-f-]{32,36}/g, ":id")} failed: HTTP ${res.status} ${json.code ?? ""}`.trim());
      return json;
    }
  }
  const query = async (filter) => {
    const out = [];
    let cursor;
    do {
      const r = await request("POST", `/v1/databases/${dbId}/query`, { page_size: 100, ...(filter ? { filter } : {}), ...(cursor ? { start_cursor: cursor } : {}) });
      out.push(...(r.results ?? []).map(parseRow));
      cursor = r.has_more ? r.next_cursor : undefined;
    } while (cursor);
    return out;
  };
  return {
    listRows: () => query(),
    findRow: async (reportId) => (await query({ property: "Report ID", rich_text: { equals: reportId } }))[0] ?? null,
    createRow: (properties) => request("POST", "/v1/pages", { parent: { database_id: dbId }, properties }),
    updateRow: (pageId, properties) => request("PATCH", `/v1/pages/${pageId}`, { properties }),
  };
}

// The endpoint ignores anything past 50 updates in a call.
const CLOSE_BATCH = 50;
const CLOSE_BATCHES = 4;

/**
 * One sync pass: every server report is in Notion exactly once; a report closed in Notion (Fixed/Rejected) is closed on
 * the server, so its answer stops being "disputed"; a report closed or reopened on the server (the /admin page) is closed or reopened in Notion.
 * `exportReports()` returns the server's reports; `markOnServer([{id, status: "fixed"|"rejected", note}])` closes up to 50 in
 * one call. The server rate-limits calls (5 a minute), so a sync is one read and at most four writes; the rest of a bigger
 * backlog goes on the next run. One report that Notion
 * refuses is recorded in `failed` and the rest carry on. Run it from one machine only (the server's timer): the
 * find-then-create is not atomic, so two syncs in the same second could both create a row.
 */
export async function syncReports({ notion, exportReports, markOnServer }) {
  const reports = await exportReports();
  const rows = new Map((await notion.listRows()).map((r) => [r.reportId, r]));
  const out = { created: [], closedOnServer: [], closedInNotion: [], reopenedInNotion: [], failed: [] };
  const toClose = [];
  for (const r of reports) {
    try {
      await syncOne(r);
    } catch (err) {
      out.failed.push({ id: r.id, error: err instanceof Error ? err.message : "failed" });
    }
  }
  for (let i = 0; i < Math.min(toClose.length, CLOSE_BATCH * CLOSE_BATCHES); i += CLOSE_BATCH) {
    const batch = toClose.slice(i, i + CLOSE_BATCH);
    await markOnServer(batch);
    out.closedOnServer.push(...batch.map((u) => u.id));
  }
  return out;

  async function syncOne(r) {
    let row = rows.get(r.id);
    // Re-check before creating: another machine may have created it since the list above was read.
    row ??= await notion.findRow(r.id);
    if (!row) {
      await notion.createRow(reportToProperties(r));
      out.created.push(r.id);
      return;
    }
    const reopened = r.status === "open" && row.status !== "Open" && Date.parse(row.editedAt) < Date.parse(r.reopenedAt);
    if (reopened) {
      await notion.updateRow(row.pageId, { Status: { select: { name: "Open" } }, ...CLEAR_CLAIM });
      out.reopenedInNotion.push(r.id);
    } else if (row.status !== "Open" && STATUSES.includes(row.status) && r.status === "open") {
      toClose.push({ id: r.id, status: row.status.toLowerCase(), note: row.note.slice(0, 500) || undefined });
    } else if (row.status === "Open" && r.status !== "open") {
      await notion.updateRow(row.pageId, {
        Status: { select: { name: capital(r.status) } },
        Note: { rich_text: rt(r.note, 1000) },
        "Claimed by": { rich_text: [] },
        "Claimed at": { date: null },
      });
      out.closedInNotion.push(r.id);
    }
  }
}

const CLAIM_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Takes a report for one machine so the server and the Mac never fix the same one: writes "<who>:<nonce>" in the row,
 * waits a moment, reads it back, and proceeds only if it is still its own. A claim older than 6 hours is stale and can be
 * taken over. Best effort (Notion has no compare-and-set); fixes are also checked against git history, see TRIAGE.md.
 */
export async function claimReport(notion, reportId, who, { now = Date.now(), settleMs = 2000, nonce = Math.random().toString(36).slice(2, 8), ttlMs = CLAIM_TTL_MS } = {}) {
  const row = await notion.findRow(reportId);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.status !== "Open") return { ok: false, reason: "not_open" };
  if (row.claimedBy && row.claimedAt && now - Date.parse(row.claimedAt) < ttlMs) return { ok: false, reason: "claimed", by: row.claimedBy };
  const mine = `${who}:${nonce}`;
  await notion.updateRow(row.pageId, { "Claimed by": { rich_text: rt(mine) }, "Claimed at": { date: { start: new Date(now).toISOString() } } });
  if (settleMs) await sleep(settleMs);
  const after = await notion.findRow(reportId);
  return after?.claimedBy === mine ? { ok: true, claim: mine } : { ok: false, reason: "lost", by: after?.claimedBy };
}

const CLEAR_CLAIM = { "Claimed by": { rich_text: [] }, "Claimed at": { date: null } };

export async function releaseReport(notion, reportId) {
  const row = await notion.findRow(reportId);
  if (!row) return false;
  await notion.updateRow(row.pageId, CLEAR_CLAIM);
  return true;
}

/** Sets Fixed or Rejected with a note (and the fixing commit), and frees the claim. */
export async function closeReport(notion, reportId, status, note = "", { commit } = {}) {
  if (status !== "Fixed" && status !== "Rejected") throw new Error("status must be Fixed or Rejected");
  const row = await notion.findRow(reportId);
  if (!row) throw new Error(`report ${reportId} is not in Notion`);
  const full = commit && !note.includes(commit) ? `${note} [commit ${commit}]`.trim() : note;
  await notion.updateRow(row.pageId, { Status: { select: { name: status } }, Note: { rich_text: rt(full, 1000) }, ...CLEAR_CLAIM });
  return true;
}

/** Open reports, oldest first. */
export async function listOpen(notion) {
  return (await notion.listRows()).filter((r) => r.status === "Open").sort((a, b) => a.reportedAt.localeCompare(b.reportedAt));
}
