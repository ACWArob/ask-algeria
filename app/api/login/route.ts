import { readJson, readText } from "@/lib/body";
import { NextResponse } from "next/server";
import { COOKIE } from "@/lib/config";
import { safeEqual, signToken } from "@/lib/auth";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { sharedKv } from "@/lib/kv";
import { hashIp } from "@/lib/spend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Login attempts per 10 minutes, counted in the shared store: 20 per visitor, 300 for everyone together. */
async function loginAllowed(ip: string): Promise<boolean> {
  const kv = sharedKv();
  if (!kv) return true;
  const bucket = Math.floor(Date.now() / 600_000);
  const mine = `aa:login:${bucket}:${hashIp(ip)}`;
  const all = `aa:login:${bucket}:all`;
  const r = await kv.pipeline([["INCR", mine], ["EXPIRE", mine, 900], ["INCR", all], ["EXPIRE", all, 900]]);
  if (!r) return true; // store down: the per-server limit still applies
  return Number(r[0]) <= 20 && Number(r[2]) <= 300;
}

function safeNext(v: unknown): string {
  const s = typeof v === "string" ? v : "/";
  // A path on this site only: "/\\evil.com" or "//evil.com" would be read as another host.
  return /^\/(?![/\\])/.test(s) && !s.startsWith("/api/") && !/[\u0000-\u001f\\]/.test(s) ? s : "/";
}

/** Accepts JSON {password, next} or a classic form post (works without JS). */
export async function POST(req: Request) {
  const isForm = (req.headers.get("content-type") ?? "").includes("form");
  let password = "";
  let next = "/";
  try {
    if (isForm) {
      // The login page posts a plain urlencoded form; read it with the same size cap as JSON.
      const f = new URLSearchParams(await readText(req, 8_000));
      password = String(f.get("password") ?? "");
      next = safeNext(f.get("next"));
    } else {
      const j = await readJson<{ password?: unknown; next?: unknown }>(req, 8_000);
      password = typeof j.password === "string" ? j.password : "";
      next = safeNext(j.next);
    }
  } catch {
    /* fall through with empty password */
  }

  const fail = (code: string, status: number) =>
    isForm
      ? NextResponse.redirect(new URL(`/login?error=${code}&next=${encodeURIComponent(next)}`, req.url), 303)
      : NextResponse.json({ ok: false, error: code }, { status });

  const ip = clientIp(req.headers);
  const rl = rateLimit(`login:${ip}`, 10);
  if (!rl.ok) return fail("tooMany", 429);
  // The per-minute limit above is per server; this one is shared across all of them (Upstash).
  if (!(await loginAllowed(ip))) return fail("tooMany", 429);

  const expected = process.env.SITE_PASSWORD;
  if (!expected) return fail("notConfigured", 500);
  if (!(await safeEqual(password, expected))) return fail("error", 401);

  const token = await signToken({ AUTH_SECRET: process.env.AUTH_SECRET, SITE_PASSWORD: expected }, COOKIE.maxAgeSeconds);
  const res = isForm ? NextResponse.redirect(new URL(next, req.url), 303) : NextResponse.json({ ok: true, next });
  res.cookies.set(COOKIE.session, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" && !process.env.INSECURE_COOKIE,
    sameSite: "lax",
    path: "/",
    maxAge: COOKIE.maxAgeSeconds,
  });
  return res;
}
