import { describe, expect, it, vi } from "vitest";
import { claimReport, closeReport, createNotion, listOpen, releaseReport, reportToProperties, syncReports } from "../scripts/lib/reports-notion.mjs";

vi.mock("server-only", () => ({}));

function textOf(p: any): string {
  return (p?.rich_text ?? []).map((t: any) => t.text.content).join("");
}

/** A tiny in-memory Notion: query / create / update on one database, enough for the sync and claim code. */
function fakeNotion() {
  const pages = new Map<string, { id: string; properties: Record<string, any> }>();
  const calls: string[] = [];
  let n = 0;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : {};
    calls.push(`${method} ${path}`);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-notion-token");
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (method === "POST" && /\/databases\/db1\/query$/.test(path)) {
      const f = body.filter?.rich_text ? body.filter : null; // {property, rich_text: {equals}}
      const all = [...pages.values()].filter((pg) => !f || textOf(pg.properties[f.property]) === f.rich_text.equals);
      return json({ results: all, has_more: false });
    }
    if (method === "POST" && path === "/v1/pages") {
      const id = `page${++n}`;
      pages.set(id, { id, properties: body.properties });
      return json({ id });
    }
    const m = /^\/v1\/pages\/(.+)$/.exec(path);
    if (m && method === "GET") return json(pages.get(m[1]));
    if (m && method === "PATCH") {
      Object.assign(pages.get(m[1])!.properties, body.properties);
      return json({ id: m[1] });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { notion: createNotion({ token: "test-notion-token", dbId: "db1", fetch: fetchImpl }), pages, calls };
}

const report = (id: string, over: Record<string, unknown> = {}) => ({
  id, at: "2026-12-07T10:00:00.000Z", status: "open", reason: "outdated", question: `question ${id}`, answer: "A".repeat(3000),
  sources: [{ title: "Fees", url: "https://www.interieur.gov.dz/fees" }], lang: "fr", place: "Lyon", version: "abc1234", link: "https://www.interieur.gov.dz/new", text: "fee is 6000", ...over,
});

const server = (reports: ReturnType<typeof report>[]) => {
  const marked: { id: string; status: string; note?: string }[] = [];
  const batches: number[] = [];
  return {
    marked,
    batches,
    exportReports: async () => reports,
    markOnServer: async (updates: { id: string; status: string; note?: string }[]) => {
      batches.push(updates.length);
      for (const { id, status, note } of updates) {
        marked.push({ id, status, note });
        const r = reports.find((x) => x.id === id);
        if (r) r.status = status;
      }
    },
  };
};


describe("reportToProperties", () => {
  it("keeps the report id, status, reason and the fields the triage needs, and caps long text", () => {
    const p = reportToProperties(report("r1")) as Record<string, any>;
    expect(textOf(p["Report ID"])).toBe("r1");
    expect(p.Status.select.name).toBe("Open");
    expect(p.Reason.select.name).toBe("outdated");
    expect(p.Language.select.name).toBe("fr");
    expect(textOf(p.Place)).toBe("Lyon");
    expect(textOf(p.Version)).toBe("abc1234");
    expect(p.Link.url).toBe("https://www.interieur.gov.dz/new");
    expect(textOf(p.Question)).toBe("question r1");
    expect(textOf(p["Answer excerpt"]).length).toBeLessThanOrEqual(1500);
    expect(textOf(p.Sources)).toContain("https://www.interieur.gov.dz/fees");
    expect(p.Name.title[0].text.content.length).toBeLessThanOrEqual(100);
  });
});

describe("syncReports is idempotent by report id", () => {
  it("creates each report once, however often it runs", async () => {
    const f = fakeNotion();
    const s = server([report("r1"), report("r2")]);
    const first = await syncReports({ notion: f.notion, ...s });
    expect(first.created).toEqual(["r1", "r2"]);
    const second = await syncReports({ notion: f.notion, ...s });
    expect(second.created).toEqual([]);
    expect(f.pages.size).toBe(2);
    s.exportReports = async () => [report("r1"), report("r2"), report("r3")];
    expect((await syncReports({ notion: f.notion, ...s })).created).toEqual(["r3"]);
    expect(f.pages.size).toBe(3);
  });

  it("two overlapping runs that both saw the same Notion state don't double-create when the second re-checks", async () => {
    const f = fakeNotion();
    const s = server([report("r1")]);
    await syncReports({ notion: f.notion, ...s });
    // a second machine started from an older view of the list: the create step re-checks the id first
    const stale = { ...f.notion, listRows: async () => [] };
    const r = await syncReports({ notion: stale as typeof f.notion, ...s });
    expect(r.created).toEqual([]);
    expect(f.pages.size).toBe(1);
  });

  it("passes Fixed and Rejected from Notion to the server once, and Open stays Open", async () => {
    const f = fakeNotion();
    const s = server([report("r1"), report("r2"), report("r3")]);
    await syncReports({ notion: f.notion, ...s });
    await closeReport(f.notion, "r1", "Fixed", "fixed in abc1234");
    await closeReport(f.notion, "r2", "Rejected", "answer was right");
    const a = await syncReports({ notion: f.notion, ...s });
    expect(a.closedOnServer).toEqual(["r1", "r2"]);
    expect(s.marked).toEqual([{ id: "r1", status: "fixed", note: "fixed in abc1234" }, { id: "r2", status: "rejected", note: "answer was right" }]);
    const b = await syncReports({ notion: f.notion, ...s });
    expect(b.closedOnServer).toEqual([]);
    expect(s.marked).toHaveLength(2);
    expect(s.batches).toEqual([2]); // one call to the server for both, none the second time
  });

  it("one report Notion refuses doesn't stop the others, and is listed as failed", async () => {
    const f = fakeNotion();
    const realCreate = f.notion.createRow;
    f.notion.createRow = async (props: any) => {
      if (textOf(props["Report ID"]) === "bad") throw new Error("Notion POST /v1/pages failed: HTTP 400 validation_error");
      return realCreate(props);
    };
    const s = server([report("r1"), report("bad"), report("r3")]);
    const r = await syncReports({ notion: f.notion, ...s });
    expect(r.created).toEqual(["r1", "r3"]);
    expect(r.failed).toEqual([{ id: "bad", error: expect.stringContaining("HTTP 400") }]);
  });

  it("a report closed on the server (the /admin page) becomes closed in Notion", async () => {
    const f = fakeNotion();
    const s = server([report("r1")]);
    await syncReports({ notion: f.notion, ...s });
    s.exportReports = async () => [report("r1", { status: "rejected", note: "checked by Adam" })];
    const r = await syncReports({ notion: f.notion, ...s });
    expect(r.closedInNotion).toEqual(["r1"]);
    expect([...f.pages.values()][0].properties.Status.select.name).toBe("Rejected");
  });
});

describe("claiming a report so the server and the Mac never fix it twice", () => {
  const NOW = Date.parse("2026-12-07T12:00:00Z");
  const setup = async () => {
    const f = fakeNotion();
    await syncReports({ notion: f.notion, ...server([report("r1"), report("r2")]) });
    return f;
  };

  it("the first claim wins; the other machine is told no until it expires", async () => {
    const f = await setup();
    expect((await claimReport(f.notion, "r1", "server", { now: NOW, settleMs: 0, nonce: "aaa" })).ok).toBe(true);
    const other = await claimReport(f.notion, "r1", "mac", { now: NOW + 60_000, settleMs: 0, nonce: "bbb" });
    expect(other).toMatchObject({ ok: false, reason: "claimed" });
    expect((await claimReport(f.notion, "r1", "mac", { now: NOW + 7 * 3600_000, settleMs: 0, nonce: "ccc" })).ok).toBe(true); // the first claim went stale
  });

  it("when two machines write at once, only the one whose claim is still there after the check proceeds", async () => {
    const f = await setup();
    const row = (await f.notion.listRows()).find((r: any) => r.reportId === "r1")!;
    const both = await Promise.all([
      claimReport(f.notion, "r1", "server", { now: NOW, settleMs: 0, nonce: "aaa" }),
      claimReport(f.notion, "r1", "mac", { now: NOW, settleMs: 0, nonce: "bbb" }),
    ]);
    expect(both.filter((c: any) => c.ok)).toHaveLength(1);
    void row;
  });

  it("refuses a report that is no longer Open, and release frees it", async () => {
    const f = await setup();
    await closeReport(f.notion, "r2", "Fixed", "done");
    expect(await claimReport(f.notion, "r2", "mac", { now: NOW, settleMs: 0, nonce: "x" })).toMatchObject({ ok: false, reason: "not_open" });
    await claimReport(f.notion, "r1", "server", { now: NOW, settleMs: 0, nonce: "aaa" });
    await releaseReport(f.notion, "r1");
    expect((await claimReport(f.notion, "r1", "mac", { now: NOW, settleMs: 0, nonce: "bbb" })).ok).toBe(true);
  });

  it("listOpen returns only Open reports, with the fields the triage needs, and closing clears the claim", async () => {
    const f = await setup();
    await claimReport(f.notion, "r1", "server", { now: NOW, settleMs: 0, nonce: "aaa" });
    await closeReport(f.notion, "r1", "Fixed", "fixed in abc1234", { commit: "abc1234" });
    const open = await listOpen(f.notion);
    expect(open.map((r: any) => r.reportId)).toEqual(["r2"]);
    expect(open[0]).toMatchObject({ question: "question r2", language: "fr", place: "Lyon", version: "abc1234", reason: "outdated" });
    const closed = [...f.pages.values()].find((p) => textOf(p.properties["Report ID"]) === "r1")!;
    expect(textOf(closed.properties["Claimed by"])).toBe("");
    expect(textOf(closed.properties.Note)).toContain("abc1234");
  });
});

describe("a big backlog of closed reports", () => {
  it("is sent in batches the server accepts (50 at a time, notes capped), at most four batches a run", async () => {
    const f = fakeNotion();
    const s = server(Array.from({ length: 230 }, (_, i) => report(`r${i}`)));
    await syncReports({ notion: f.notion, ...s });
    for (const p of f.pages.values()) Object.assign(p.properties, { Status: { select: { name: "Fixed" } }, Note: { rich_text: [{ text: { content: "ن".repeat(900) } }] } });
    const a = await syncReports({ notion: f.notion, ...s });
    expect(s.batches).toEqual([50, 50, 50, 50]);
    expect(a.closedOnServer).toHaveLength(200);
    expect(s.marked.every((m) => m.note!.length <= 500)).toBe(true);
    const b = await syncReports({ notion: f.notion, ...s });
    expect(b.closedOnServer).toHaveLength(30);
  });

  it("the endpoint takes a full batch of 50 long Arabic notes", async () => {
    vi.stubEnv("REPORTS_TOKEN", "r".repeat(40));
    vi.stubEnv("VERCEL", "1");
    const { POST } = await import("@/app/api/admin/reports/route");
    const updates = Array.from({ length: 50 }, (_, i) => ({ id: `rmissing${i}`, status: "fixed", note: "ن".repeat(500) }));
    const body = JSON.stringify({ updates });
    // a real client declares the size in bytes, about twice the character count here
    const headers = { authorization: `Bearer ${"r".repeat(40)}`, "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), "x-vercel-forwarded-for": "9.7.7.7" };
    const res = await POST(new Request("http://x/api/admin/reports", { method: "POST", headers, body }));
    expect(res.status).toBe(200);
    vi.unstubAllEnvs();
  });
});

describe("Reopen on /admin", () => {
  const edit = (f: ReturnType<typeof fakeNotion>, at: string) => {
    for (const p of f.pages.values()) Object.assign(p, { last_edited_time: at });
  };

  it("reaches Notion instead of being closed again by the next sync", async () => {
    const f = fakeNotion();
    const s = server([report("r1")]);
    await syncReports({ notion: f.notion, ...s });
    await closeReport(f.notion, "r1", "Fixed", "done");
    edit(f, "2026-12-08T10:00:00.000Z");
    s.exportReports = async () => [report("r1", { reopenedAt: "2026-12-08T12:00:00.000Z" })];
    const a = await syncReports({ notion: f.notion, ...s });
    expect(a.closedOnServer).toEqual([]);
    expect(a.reopenedInNotion).toEqual(["r1"]);
    expect([...f.pages.values()][0].properties.Status.select.name).toBe("Open");
    // closed again in Notion after the reopen: that is newer, so it goes to the server
    await closeReport(f.notion, "r1", "Rejected", "checked again");
    edit(f, "2026-12-08T13:00:00.000Z");
    expect((await syncReports({ notion: f.notion, ...s })).closedOnServer).toEqual(["r1"]);
  });

  it("is recorded on the report, and cleared when it is closed again", async () => {
    const { fileReport, resetReports, sanitizeReport, setReportStatus } = await import("@/lib/reports");
    resetReports();
    const r = await fileReport(sanitizeReport({ reason: "other", question: "q", answer: "a" }));
    await setReportStatus(r.id, "fixed");
    expect((await setReportStatus(r.id, "open"))!.reopenedAt).toMatch(/^\d{4}-/);
    expect((await setReportStatus(r.id, "rejected"))!.reopenedAt).toBeUndefined();
  });
});
