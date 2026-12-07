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

async function call(method: "GET" | "POST", opts: { auth?: "cookie" | "bearer" | "badbearer" | "none"; body?: unknown; query?: string; form?: boolean; ip?: string } = {}) {
  const { GET, POST } = await import("@/app/api/admin/reports/route");
  const headers: Record<string, string> = { "x-vercel-forwarded-for": opts.ip ?? "9.4.4.4" };
  if (opts.auth === "cookie") headers.cookie = `${ADMIN_COOKIE}=${await signAdminCookie(env)}`;
  if (opts.auth === "bearer") headers.authorization = `Bearer ${TOKEN}`;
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
