import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_COOKIE, signAdminCookie } from "@/lib/admin";
import { setSharedKv } from "@/lib/kv";
import { fileReport, issueRef, listReports, resetReports, sanitizeReport, disputedMembers } from "@/lib/reports";

vi.mock("server-only", () => ({}));

const TOKEN = "t".repeat(40); // made up, for tests only
const env = { ADMIN_TOKEN: TOKEN, AUTH_SECRET: "test-secret-abc" };

beforeEach(() => {
  resetReports();
  setSharedKv(null);
  vi.stubEnv("ADMIN_TOKEN", TOKEN);
  vi.stubEnv("AUTH_SECRET", "test-secret-abc");
  vi.stubEnv("VERCEL", "1");
});
afterEach(() => vi.unstubAllEnvs());

const file = (over: Record<string, unknown> = {}, ref?: string) =>
  fileReport(sanitizeReport({ reason: "wrong_info", question: "q", answer: "a", ref, ...over }));

const RTOKEN = "r".repeat(40); // made up, for tests only

async function call(method: "GET" | "POST", opts: { auth?: "cookie" | "bearer" | "badbearer" | "reports" | "none"; body?: unknown; query?: string; form?: boolean; ip?: string } = {}) {
  const { GET, POST } = await import("@/app/api/admin/reports/route");
  const headers: Record<string, string> = { "x-vercel-forwarded-for": opts.ip ?? "9.4.4.4" };
  if (opts.auth === "cookie") headers.cookie = `${ADMIN_COOKIE}=${await signAdminCookie(env)}`;
  if (opts.auth === "bearer") headers.authorization = `Bearer ${TOKEN}`;
  if (opts.auth === "reports") headers.authorization = `Bearer ${RTOKEN}`;
  if (opts.auth === "badbearer") headers.authorization = `Bearer ${"x".repeat(40)}`;
  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
    headers["content-type"] = opts.form ? "application/x-www-form-urlencoded" : "application/json";
    body = opts.form ? new URLSearchParams(opts.body as Record<string, string>) : JSON.stringify(opts.body);
  }
  const req = new Request(`http://x/api/admin/reports${opts.query ?? ""}`, { method, headers, body });
  return method === "GET" ? GET(req) : POST(req);
}

describe("/api/admin/reports", () => {
  it("refuses everyone without the admin cookie or the token", async () => {
    await file();
    for (const auth of ["none", "badbearer"] as const) {
      expect((await call("GET", { auth })).status).toBe(401);
      expect((await call("POST", { auth, body: { updates: [] } })).status).toBe(401);
    }
    // a site-login-style or unrelated cookie is not enough, and the token in the URL is ignored
    expect((await call("GET", { auth: "none", query: `?token=${TOKEN}` })).status).toBe(401);
  });

  it("exports open reports as JSON for the cookie and for the bearer token", async () => {
    const a = await file({ question: "first" });
    for (const auth of ["cookie", "bearer"] as const) {
      const r = await call("GET", { auth, ip: auth === "cookie" ? "9.4.4.5" : "9.4.4.6" });
      expect(r.status).toBe(200);
      expect(r.headers.get("cache-control")).toContain("no-store");
      const j = await r.json();
      expect(j.notice).toMatch(/untrusted/i);
      expect(j.reports.map((x: { id: string }) => x.id)).toEqual([a.id]);
    }
  });

  it("marks reports fixed or rejected with a note, and ends the dispute", async () => {
    const ref = issueRef("q:abc123", env);
    const a = await file({}, ref);
    const b = await file({ question: "other" });
    const r = await call("POST", { auth: "bearer", body: { updates: [{ id: a.id, status: "fixed", note: "fixed in abc1234" }, { id: b.id, status: "rejected", note: "right as is" }, { id: "nope", status: "fixed" }] } });
    expect(r.status).toBe(200);
    expect((await r.json()).updated).toEqual([a.id, b.id]);
    expect(await listReports("open")).toHaveLength(0);
    expect((await listReports("fixed"))[0].note).toBe("fixed in abc1234");
    expect((await disputedMembers()).size).toBe(0);
  });

  it("the admin page's form post works with the cookie only, and goes back to /admin", async () => {
    const a = await file();
    const denied = await call("POST", { auth: "none", form: true, body: { id: a.id, status: "fixed" } });
    expect(denied.status).toBe(401);
    const ok = await call("POST", { auth: "cookie", form: true, body: { id: a.id, status: "rejected", note: "n" }, ip: "9.4.4.9" });
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toContain("/admin");
    expect((await listReports("rejected"))).toHaveLength(1);
  });

  it("the bearer token does not grant the per-visitor-limit bypass on /api/ask", async () => {
    const { adminFromRequest } = await import("@/lib/admin");
    expect(await adminFromRequest(new Request("http://x/api/ask", { headers: { authorization: `Bearer ${TOKEN}` } }), env)).toBe(false);
  });
});

describe("the export token for the kotrai server (REPORTS_TOKEN)", () => {
  beforeEach(() => vi.stubEnv("REPORTS_TOKEN", RTOKEN));

  it("is off until REPORTS_TOKEN is set to 16+ characters", async () => {
    vi.stubEnv("REPORTS_TOKEN", "");
    expect((await call("GET", { auth: "reports", ip: "9.5.0.1" })).status).toBe(401);
    vi.stubEnv("REPORTS_TOKEN", "short");
    expect((await call("GET", { auth: "reports", ip: "9.5.0.2" })).status).toBe(401);
  });

  it("exports reports, and marks them, with the bearer token", async () => {
    const a = await file({ question: "one" });
    const r = await call("GET", { auth: "reports", query: "?status=all", ip: "9.5.0.3" });
    expect(r.status).toBe(200);
    expect((await r.json()).reports.map((x: { id: string }) => x.id)).toEqual([a.id]);
    const m = await call("POST", { auth: "reports", body: { updates: [{ id: a.id, status: "fixed", note: "n" }] }, ip: "9.5.0.4" });
    expect((await m.json()).updated).toEqual([a.id]);
  });

  it("is idempotent: asking again returns the same reports and changes nothing", async () => {
    await file({ question: "one" });
    await file({ question: "two" });
    const before = await listReports();
    const a = await (await call("GET", { auth: "reports", query: "?status=all", ip: "9.5.0.5" })).json();
    const b = await (await call("GET", { auth: "reports", query: "?status=all", ip: "9.5.0.6" })).json();
    expect(b).toEqual(a);
    expect(await listReports()).toEqual(before);
  });

  it("?since= returns only newer reports, so a poller can ask for what it hasn't seen", async () => {
    const old = await fileReport(sanitizeReport({ reason: "other", question: "old", answer: "a" }), Date.parse("2026-12-01T00:00:00Z"));
    const fresh = await fileReport(sanitizeReport({ reason: "other", question: "new", answer: "a" }), Date.parse("2026-12-07T00:00:00Z"));
    const j = await (await call("GET", { auth: "reports", query: "?status=all&since=2026-12-05T00:00:00Z", ip: "9.5.0.7" })).json();
    expect(j.reports.map((x: { id: string }) => x.id)).toEqual([fresh.id]);
    const all = await (await call("GET", { auth: "reports", query: "?status=all&since=not-a-date", ip: "9.5.0.8" })).json();
    expect(all.reports.map((x: { id: string }) => x.id).sort()).toEqual([old.id, fresh.id].sort());
  });

  it("the export token cannot sign in to /admin and gives no per-visitor-limit bypass", async () => {
    const { adminTokenMatches, adminFromRequest } = await import("@/lib/admin");
    expect(await adminTokenMatches(process.env, RTOKEN)).toBe(false);
    expect(await adminFromRequest(new Request("http://x/api/ask", { headers: { authorization: `Bearer ${RTOKEN}` } }))).toBe(false);
  });

  it("a wrong token and a token in the URL are refused, and wrong guesses are rate-limited", async () => {
    expect((await call("GET", { auth: "badbearer", ip: "9.5.1.1" })).status).toBe(401);
    expect((await call("GET", { auth: "none", query: `?token=${RTOKEN}&status=all`, ip: "9.5.1.2" })).status).toBe(401);
    for (let i = 0; i < 6; i++) await call("GET", { auth: "badbearer", ip: "9.5.1.3" });
    expect((await call("GET", { auth: "reports", ip: "9.5.1.3" })).status).toBe(401); // locked out for this address, even with the right token
  });
});

describe("the password-protected site and the reports token", () => {
  const through = async (path: string, headers: Record<string, string> = {}) => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    return proxy(new NextRequest(`https://www.algeriagov.online${path}`, { headers }));
  };

  it("lets a bearer request reach the reports endpoint, which checks the token itself", async () => {
    vi.stubEnv("SITE_PASSWORD", "site-pass");
    expect((await through("/api/admin/reports?status=all", { authorization: `Bearer ${RTOKEN}` })).status).toBe(200);
  });

  it("keeps everything else behind the password, bearer header or not", async () => {
    vi.stubEnv("SITE_PASSWORD", "site-pass");
    expect((await through("/api/admin/reports")).status).toBe(401);
    expect((await through("/api/ask", { authorization: `Bearer ${RTOKEN}` })).status).toBe(401);
    expect((await through("/api/admin/reports/x", { authorization: `Bearer ${RTOKEN}` })).status).toBe(401);
    expect((await through("/admin", { authorization: `Bearer ${RTOKEN}` })).status).toBe(307);
  });
});
