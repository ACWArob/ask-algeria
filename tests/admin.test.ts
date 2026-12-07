import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_COOKIE, adminFromRequest, signAdminCookie, verifyAdminCookie } from "@/lib/admin";
import { signToken } from "@/lib/auth";
import { allowAi, reserveAiCall, resetSpend } from "@/lib/spend";
import { setSharedKv } from "@/lib/kv";

const DAY = 86400;
const TOKEN = "a".repeat(40); // a made-up value for tests only
const env = { ADMIN_TOKEN: TOKEN, AUTH_SECRET: "test-secret-abc" };
const NOON = Date.parse("2026-11-03T12:00:00Z");

describe("admin cookie", () => {
  it("signs and verifies", async () => {
    const c = await signAdminCookie(env, 7 * DAY);
    expect(await verifyAdminCookie(env, c)).toBe(true);
  });

  it("denies forged, tampered and expired cookies", async () => {
    const c = await signAdminCookie(env, 7 * DAY);
    const [exp, sig] = c.split(".");
    expect(await verifyAdminCookie(env, `${Number(exp) + 1000}.${sig}`)).toBe(false); // longer expiry, same signature
    expect(await verifyAdminCookie(env, `${exp}.${sig.slice(0, -2)}xx`)).toBe(false);
    expect(await verifyAdminCookie(env, c, Date.now() + 8 * DAY * 1000)).toBe(false);
    expect(await verifyAdminCookie(env, "")).toBe(false);
    expect(await verifyAdminCookie(env, undefined)).toBe(false);
    expect(await verifyAdminCookie(env, "garbage")).toBe(false);
    expect(await verifyAdminCookie(env, `${Math.floor(Date.now() / 1000) + DAY}.${"A".repeat(43)}`)).toBe(false);
  });

  it("is not valid under another secret, another token, or with the admin token unset or too short", async () => {
    const c = await signAdminCookie(env, DAY);
    expect(await verifyAdminCookie({ ...env, AUTH_SECRET: "other" }, c)).toBe(false);
    expect(await verifyAdminCookie({ ...env, ADMIN_TOKEN: "b".repeat(40) }, c)).toBe(false); // rotating the token logs admin out
    expect(await verifyAdminCookie({ AUTH_SECRET: env.AUTH_SECRET }, c)).toBe(false);
    expect(await verifyAdminCookie({ ...env, ADMIN_TOKEN: "short" }, c)).toBe(false);
    await expect(signAdminCookie({ ADMIN_TOKEN: "short" }, DAY)).rejects.toThrow();
  });

  it("is not the site-login cookie, in either direction", async () => {
    const site = await signToken({ AUTH_SECRET: env.AUTH_SECRET }, DAY);
    expect(await verifyAdminCookie(env, site)).toBe(false);
    const admin = await signAdminCookie(env, DAY);
    const { verifyToken } = await import("@/lib/auth");
    expect(await verifyToken({ AUTH_SECRET: env.AUTH_SECRET }, admin)).toBe(false);
  });

  it("works without AUTH_SECRET by using IP_HASH_SECRET, and still works with neither", async () => {
    const a = { ADMIN_TOKEN: TOKEN, IP_HASH_SECRET: "ip-secret" };
    expect(await verifyAdminCookie(a, await signAdminCookie(a, DAY))).toBe(true);
    const b = { ADMIN_TOKEN: TOKEN };
    expect(await verifyAdminCookie(b, await signAdminCookie(b, DAY))).toBe(true);
  });

  it("reads the cookie from a request and ignores everything else", async () => {
    const c = await signAdminCookie(env, DAY);
    const withCookie = new Request("https://x.test/api/ask", { headers: { cookie: `a=1; ${ADMIN_COOKIE}=${c}; b=2` } });
    expect(await adminFromRequest(withCookie, env)).toBe(true);
    const twice = new Request("https://x.test/", { headers: { cookie: `${ADMIN_COOKIE}=junk; ${ADMIN_COOKIE}=${c}` } });
    expect(await adminFromRequest(twice, env)).toBe(true); // a junk copy sent first doesn't hide the real one
    expect(await adminFromRequest(new Request("https://x.test/"), env)).toBe(false);
    expect(await adminFromRequest(new Request("https://x.test/", { headers: { cookie: `${ADMIN_COOKIE}=${TOKEN}` } }), env)).toBe(false); // the raw token is not a cookie
    expect(await adminFromRequest(new Request("https://x.test/?aa_admin=" + c), env)).toBe(false); // never from the URL
    expect(await adminFromRequest(new Request("https://x.test/", { headers: { "x-admin": c, authorization: `Bearer ${c}` } }), env)).toBe(false);
  });
});

describe("admin bypass in the spending guard", () => {
  beforeEach(() => {
    resetSpend();
    setSharedKv(null);
  });

  it("an admin skips only the per-visitor limit", async () => {
    const e = { AI_DAILY_PER_IP: "2" };
    for (let i = 0; i < 2; i++) expect((await allowAi("7.7.7.7", "ask", e, NOON)).ok).toBe(true);
    expect(await allowAi("7.7.7.7", "ask", e, NOON)).toMatchObject({ ok: false, reason: "quota" });
    for (let i = 0; i < 10; i++) expect((await allowAi("7.7.7.7", "ask", e, NOON, true)).ok).toBe(true);
    // The same address without the cookie is still limited.
    expect(await allowAi("7.7.7.7", "ask", e, NOON)).toMatchObject({ ok: false, reason: "quota" });
  });

  it("admin asks don't use up the visitor's own allowance", async () => {
    const e = { AI_DAILY_PER_IP: "2" };
    for (let i = 0; i < 5; i++) await allowAi("6.6.6.6", "ask", e, NOON, true);
    expect((await allowAi("6.6.6.6", "ask", e, NOON)).ok).toBe(true);
  });

  it("the kill switch still stops an admin", async () => {
    expect(await allowAi("5.5.5.5", "ask", { AI_DISABLED: "1" }, NOON, true)).toEqual({ ok: false, reason: "disabled" });
  });

  it("the daily budget still stops an admin", async () => {
    const e = { AI_DAILY_BUDGET_USD: "0.01" };
    for (let i = 0; i < 10; i++) {
      const t = await reserveAiCall("claude-haiku-5-5", 7000, 600, e, NOON);
      if (!t.ok) throw new Error("expected a reservation");
      await t.finish({ input_tokens: 7000, output_tokens: 600 });
    }
    expect(await allowAi("4.4.4.4", "ask", e, NOON, true)).toEqual({ ok: false, reason: "budget" });
  });

  it("public site without a hashing secret still blocks an admin", async () => {
    expect(await allowAi("3.3.3.3", "ask", { PUBLIC_SITE: "1" }, NOON, true)).toEqual({ ok: false, reason: "disabled" });
  });
});

describe("admin sign-in route", () => {
  const post = async (token: string, ip = "9.1.1.1") => {
    const { POST } = await import("@/app/api/admin/login/route");
    return POST(new Request("https://x.test/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-vercel-forwarded-for": ip },
      body: new URLSearchParams({ token }),
    }));
  };

  beforeEach(() => {
    setSharedKv(null);
    vi.stubEnv("ADMIN_TOKEN", TOKEN);
    vi.stubEnv("AUTH_SECRET", "test-secret-abc");
    vi.stubEnv("VERCEL", "1");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("a wrong token is denied and sets no cookie; the right one sets an HttpOnly cookie that verifies", async () => {
    const bad = await post("b".repeat(40));
    expect(bad.headers.get("location")).toContain("error=error");
    expect(bad.headers.get("set-cookie")).toBeNull();
    const ok = await post(TOKEN);
    const set = ok.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/httponly/i);
    expect(set).toMatch(/samesite=strict/i);
    expect(set).not.toContain(TOKEN);
    expect(ok.headers.get("location") ?? "").not.toContain(TOKEN);
    expect(await verifyAdminCookie(env, decodeURIComponent(set.split(";")[0].split("=")[1]))).toBe(true);
  });

  it("is off when ADMIN_TOKEN is unset, even for an empty token", async () => {
    vi.stubEnv("ADMIN_TOKEN", "");
    for (const t of ["", "anything"]) {
      const r = await post(t, "9.3.3.3");
      expect(r.headers.get("location")).toContain("error=notConfigured");
      expect(r.headers.get("set-cookie")).toBeNull();
    }
  });

  it("stops guessing after a few wrong attempts, even with the right token", async () => {
    for (let i = 0; i < 5; i++) await post("c".repeat(40), "9.2.2.2");
    const r = await post(TOKEN, "9.2.2.2");
    expect(r.headers.get("location")).toContain("error=tooMany");
    expect(r.headers.get("set-cookie")).toBeNull();
  });
});
