import { afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/admin/export/route";
import { ADMIN_COOKIE, signAdminCookie } from "@/lib/admin";
import { Kv, setSharedKv } from "@/lib/kv";
import { proxy } from "../proxy";

const base = "https://example.test";
const request = (path: string, cookie?: string) =>
  new NextRequest(base + path, { headers: cookie ? { cookie } : {} });

afterEach(() => {
  vi.unstubAllEnvs();
  setSharedKv(null);
});

it("hides the page and export when disabled or when no session is presented", async () => {
  vi.stubEnv("ADMIN_TOKEN", "");
  expect((await proxy(request("/admin"))).status).toBe(404);
  expect((await GET(request("/api/admin/export"))).status).toBe(404);
  vi.stubEnv("ADMIN_TOKEN", "test-token-for-admin-only");
  expect((await proxy(request("/admin"))).status).toBe(404);
  expect((await GET(request("/api/admin/export"))).status).toBe(404);
  expect((await GET(request("/api/admin/export", "locale=en"))).status).toBe(404);
  expect((await GET(request("/api/admin/export", `${ADMIN_COOKIE}=invalid`))).status).toBe(401);
});

it("exports only reviewed question text and allowed columns from the shared store", async () => {
  vi.stubEnv("PUBLIC_SITE", "1");
  vi.stubEnv("ADMIN_TOKEN", "test-token-for-admin-only");
  const approved = "How do I follow my AADL housing application?";
  const report = { at: "2026-12-23T12:00:00Z", lang: "en", reason: "outdated", status: "open" };
  setSharedKv(new Kv({
    url: "https://redis.example.test",
    token: "fixture",
    fetch: async (_input, init) => {
      const commands: string[][] = JSON.parse(String(init?.body));
      return Response.json(commands.map(([command, key, ...args]) => ({
        result: command === "LRANGE" ? ["r1", "r2"]
          : command === "MGET" ? [key, ...args].map(() => 0)
          : JSON.stringify({ ...report, id: key,
              question: key.endsWith("r1") ? approved : "Jane Example, 123 Fake Road, jane@example.org, 192.0.2.1",
              text: "private comment", ipHash: "private hash", answer: "private answer", replyTo: "reply@example.org" }),
      })));
    },
  }));
  const cookie = `${ADMIN_COOKIE}=${await signAdminCookie(process.env)}`;
  expect((await proxy(request("/admin", cookie))).status).toBe(200);
  const response = await GET(request("/api/admin/export", cookie));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const csv = await response.text();
  expect(csv.trim().split("\r\n")).toEqual([
    '"date_utc","language","rating","reason","question"',
    `"2026-12-23","en","down","outdated","${approved}"`,
    '"2026-12-23","en","down","outdated",""',
  ]);
});
