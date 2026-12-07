import { NextResponse } from "next/server";
import { readText } from "@/lib/body";
import { ADMIN_COOKIE, ADMIN_MAX_AGE_S, adminAttemptAllowed, adminEnabled, adminTokenMatches, signAdminCookie } from "@/lib/admin";
import { clientIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin sign-in: a plain form post (the token travels in the body, never in a URL), then a signed HttpOnly cookie. */
export async function POST(req: Request) {
  let token = "";
  try {
    token = String(new URLSearchParams(await readText(req, 2_000)).get("token") ?? "");
  } catch {
    /* fall through with an empty token */
  }
  const back = (code: string) => NextResponse.redirect(new URL(`/admin?error=${code}`, req.url), 303);

  const ip = clientIp(req.headers);
  if (!rateLimit(`adminlogin:${ip}`, 5).ok || !(await adminAttemptAllowed(ip))) return back("tooMany");
  if (!adminEnabled()) return back("notConfigured");
  if (!(await adminTokenMatches(process.env, token))) return back("error");

  const res = NextResponse.redirect(new URL("/admin", req.url), 303);
  res.cookies.set(ADMIN_COOKIE, await signAdminCookie(process.env), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" && !process.env.INSECURE_COOKIE,
    sameSite: "strict",
    path: "/",
    maxAge: ADMIN_MAX_AGE_S,
  });
  return res;
}
