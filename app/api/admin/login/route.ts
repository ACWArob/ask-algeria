import { NextResponse } from "next/server";
import { getDict, pickLocale } from "@/lib/i18n";
import { LANG_HEADER } from "@/lib/lang-param";
import { readText } from "@/lib/body";
import { ADMIN_COOKIE, ADMIN_MAX_AGE_S, adminAttemptAllowed, adminEnabled, adminTokenMatches, signAdminCookie } from "@/lib/admin";
import { clientIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin sign-in: a plain form post (the token travels in the body, never in a URL), then a signed HttpOnly cookie. */
export async function POST(req: Request) {
  if (!adminEnabled()) return new NextResponse(null, { status: 404 });
  let token = "";
  try {
    token = String(new URLSearchParams(await readText(req, 2_000)).get("token") ?? "");
  } catch {
    /* fall through with an empty token */
  }
  const fail = (status: 401 | 429) => {
    const copy = getDict(pickLocale({ url: req.headers.get(LANG_HEADER), acceptLanguage: req.headers.get("accept-language") })).admin;
    return new NextResponse(status === 401 ? copy.wrongToken : copy.rateLimited, {
      status,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  };

  const ip = clientIp(req.headers);
  if (!rateLimit(`adminlogin:${ip}`, 5).ok || !(await adminAttemptAllowed(ip))) return fail(429);
  if (!(await adminTokenMatches(process.env, token))) return fail(401);

  const res = NextResponse.redirect(new URL("/admin", req.url), 303);
  res.headers.set("Cache-Control", "no-store");
  res.cookies.set(ADMIN_COOKIE, await signAdminCookie(process.env), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" && !process.env.INSECURE_COOKIE,
    sameSite: "strict",
    path: "/",
    maxAge: ADMIN_MAX_AGE_S,
  });
  return res;
}
