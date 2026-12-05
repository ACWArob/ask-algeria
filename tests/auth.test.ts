import { describe, expect, it, vi } from "vitest";
import { safeEqual, signToken, verifyToken } from "@/lib/auth";

const DAY = 86400;

describe("auth tokens", () => {
  const env = { AUTH_SECRET: "test-secret-abc", SITE_PASSWORD: "pw" };

  it("signs and verifies", async () => {
    const t = await signToken(env, 7 * DAY);
    expect(await verifyToken(env, t)).toBe(true);
  });

  it("rejects tampered, expired, and foreign tokens", async () => {
    const t = await signToken(env, 7 * DAY);
    const [exp, sig] = t.split(".");
    expect(await verifyToken(env, `${Number(exp) + 1000}.${sig}`)).toBe(false);
    expect(await verifyToken(env, `${exp}.${sig.slice(0, -2)}xx`)).toBe(false);
    expect(await verifyToken(env, t, Date.now() + 8 * DAY * 1000)).toBe(false);
    expect(await verifyToken({ AUTH_SECRET: "other" }, t)).toBe(false);
    expect(await verifyToken(env, "")).toBe(false);
    expect(await verifyToken(env, "garbage")).toBe(false);
  });

  it("derives a key from SITE_PASSWORD when AUTH_SECRET is unset", async () => {
    const a = { SITE_PASSWORD: "hunter2" };
    const t = await signToken(a, DAY);
    expect(await verifyToken(a, t)).toBe(true);
    expect(await verifyToken({ SITE_PASSWORD: "hunter3" }, t)).toBe(false);
    // Using AUTH_SECRET changes the key
    expect(await verifyToken({ SITE_PASSWORD: "hunter2", AUTH_SECRET: "x" }, t)).toBe(false);
  });

  it("refuses to sign with no secret configured", async () => {
    await expect(signToken({}, DAY)).rejects.toThrow();
    expect(await verifyToken({}, "123.abc")).toBe(false);
  });

  it("safeEqual compares correctly", async () => {
    expect(await safeEqual("abc", "abc")).toBe(true);
    expect(await safeEqual("abc", "abd")).toBe(false);
    expect(await safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("shared login attempt limit", () => {
  it("refuses when the shared store has seen 21 attempts from this visitor", async () => {
    const { setSharedKv } = await import("@/lib/kv");
    const seen: unknown[] = [];
    setSharedKv({ pipeline: async (cmds: unknown[]) => (seen.push(cmds), [21, 1, 21, 1]) } as never);
    vi.stubEnv("SITE_PASSWORD", "unit-test-only");
    const { POST } = await import("@/app/api/login/route");
    const res = await POST(new Request("http://t/api/login", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "10.8.0.1" }, body: JSON.stringify({ password: "unit-test-only" }) }));
    expect(res.status).toBe(429);
    expect(JSON.stringify(seen)).toMatch(/aa:login:\d+:/);
    setSharedKv({ pipeline: async () => [1, 1, 1, 1] } as never);
    const ok = await POST(new Request("http://t/api/login", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "10.8.0.2" }, body: JSON.stringify({ password: "unit-test-only" }) }));
    expect(ok.status).toBe(200);
    setSharedKv(undefined);
    vi.unstubAllEnvs();
  });
});
