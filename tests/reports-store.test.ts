import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ADMIN_COOKIE, signAdminCookie } from "@/lib/admin";
import { Kv, setSharedKv } from "@/lib/kv";
import { fileReport, listReports, resetReports, sanitizeReport, setReportStatus } from "@/lib/reports";

vi.mock("server-only", () => ({}));
const cookie = { value: "" };
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => (cookie.value ? { value: cookie.value } : undefined) }) }));

const TOKEN = "t".repeat(40); // made up, for tests only

/** A fake Upstash whose reads or writes can be made to fail, or to be slow. */
function store() {
  const strings = new Map<string, string>();
  const lists = new Map<string, string[]>();
  const state = { failReads: false, failWrites: false, delayMs: 0, biggest: 0 };
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const cmds = JSON.parse(String(init.body)) as string[][];
    state.biggest = Math.max(state.biggest, cmds.length);
    const write = cmds.some(([op]) => op === "SET" || op === "LPUSH");
    if (write ? state.failWrites : state.failReads) return new Response("down", { status: 500 });
    if (state.delayMs) {
      await new Promise<void>((ok, no) => {
        const t = setTimeout(ok, state.delayMs);
        init.signal?.addEventListener("abort", () => { clearTimeout(t); no(new Error("aborted")); });
      });
    }
    const result = cmds.map(([op, key, ...a]) => {
      if (op === "SET") strings.set(key, a[0]);
      if (op === "GET") return strings.get(key) ?? null;
      if (op === "LPUSH") lists.set(key, [a[0], ...(lists.get(key) ?? [])]);
      if (op === "LRANGE") return (lists.get(key) ?? []).slice(Number(a[0]), Number(a[1]) + 1);
      if (op === "SMEMBERS") return [];
      return "OK";
    });
    return new Response(JSON.stringify(result.map((r) => ({ result: r }))));
  }) as typeof fetch;
  setSharedKv(new Kv({ url: "https://kv.test", token: "t", fetch: fetchImpl, timeoutMs: 20, firstTimeoutMs: 20, criticalTimeoutMs: 500 }));
  return state;
}

const draft = (over: Record<string, unknown> = {}) => sanitizeReport({ reason: "wrong_info", question: "q", answer: "a", ...over });

async function api(method: "GET" | "POST", body?: unknown, form = false) {
  const { GET, POST } = await import("@/app/api/admin/reports/route");
  const headers: Record<string, string> = { cookie: `${ADMIN_COOKIE}=${await signAdminCookie(process.env)}` };
  if (body !== undefined) headers["content-type"] = form ? "application/x-www-form-urlencoded" : "application/json";
  const req = new Request("http://x/api/admin/reports?status=all", { method, headers, body: body === undefined ? undefined : form ? new URLSearchParams(body as Record<string, string>) : JSON.stringify(body) });
  return method === "GET" ? GET(req) : POST(req);
}

async function adminPage(query: Record<string, string> = {}) {
  const { default: AdminPage } = await import("@/app/(site)/admin/page");
  cookie.value = await signAdminCookie(process.env);
  return renderToStaticMarkup(await AdminPage({ searchParams: Promise.resolve(query) }));
}

beforeEach(() => {
  resetReports();
  vi.stubEnv("ADMIN_TOKEN", TOKEN);
  vi.stubEnv("AUTH_SECRET", "test-secret-abc");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  setSharedKv(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("reading the reports from the shared store", () => {
  it("says the store failed instead of showing no reports", async () => {
    const s = store();
    await fileReport(draft());
    s.failReads = true;
    await expect(listReports()).rejects.toThrow(/store/i);
    expect((await api("GET")).status).toBe(503);
    const html = await adminPage();
    expect(html).toContain("report store didn");
    expect(html).not.toContain(">None.<");
  });

  it("reads a long list in small requests, so it fits the store's size and time limits", async () => {
    const s = store();
    for (let i = 0; i < 230; i++) await fileReport(draft({ question: `q${i}` }));
    s.biggest = 0;
    expect(await listReports()).toHaveLength(230);
    expect(s.biggest).toBeLessThanOrEqual(100);
  });

  it("shows visitor text on /admin as text, never as markup", async () => {
    await fileReport(draft({ question: "<img src=x onerror=alert(1)>", comment: "<script>alert(2)</script>", answer: "<iframe>", place: "<b>x</b>", sourceList: [{ title: "<svg onload=1>", url: "https://x.gov.dz/a\"><i>" }] }));
    const html = await adminPage();
    for (const tag of ["<img", "<script", "<iframe", "<b>x", "<svg", "<i>"]) expect(html).not.toContain(tag);
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("closing a report", () => {
  it("is an error when the store does not confirm the change", async () => {
    const s = store();
    const r = await fileReport(draft());
    s.failWrites = true;
    await expect(setReportStatus(r.id, "fixed", "n")).rejects.toThrow(/store/i);
    const res = await api("POST", { updates: [{ id: r.id, status: "fixed" }] });
    expect(res.status).toBe(503);
    const form = await api("POST", { id: r.id, status: "fixed" }, true);
    expect(form.headers.get("location")).toContain("/admin?error=store");
    expect(await adminPage({ error: "store" })).toContain("report store didn");
    s.failWrites = false;
    expect((await listReports())[0].status).toBe("open");
  });
});

describe("filing a report", () => {
  it("waits for a slow store instead of refusing the visitor's report", async () => {
    const s = store();
    s.delayMs = 80;
    await fileReport(draft({ question: "slow" }));
    s.delayMs = 0;
    expect((await listReports())[0].question).toBe("slow");
  });
});
