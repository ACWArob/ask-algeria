import { NextResponse, type NextRequest } from "next/server";
import { adminEnabled, verifyAdminCookie, ADMIN_COOKIE } from "@/lib/admin";
import { verifyToken } from "@/lib/auth";
import { COOKIE } from "@/lib/config";
import { isLocale } from "@/lib/i18n/core";
import { LANG_HEADER } from "@/lib/lang-param";
import { isPublic, SITE_URL } from "@/lib/site";

// /api/health is for the uptime monitor: no password, nothing private in it.
const PUBLIC_PATHS = new Set(["/login", "/api/login", "/robots.txt", "/api/health"]);

/** Next 16 "proxy" (was middleware.ts): the password gate, robots.txt in public mode and the noindex header. */
export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  if (pathname === "/admin" || pathname === "/admin/sign-in" || pathname === "/api/admin/login" || pathname === "/api/admin/export") {
    if (!adminEnabled() || (pathname === "/admin" && !(await verifyAdminCookie(process.env, req.cookies.get(ADMIN_COOKIE)?.value)))) {
      return withNoIndex(new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store" } }));
    }
    if (isPublic() || pathname === "/api/admin/export") {
      const response = withNoIndex(pass(req));
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
  }

  // We only use www.algeriagov.online: the old Vercel address forwards there (preview deployments keep their own).
  if (req.nextUrl.hostname === "ask-algeria.vercel.app") return NextResponse.redirect(`${SITE_URL}${pathname}${search}`, 308);

  // Public launch (PUBLIC_SITE=1): no password, indexable, robots.txt from /api/robots, no login page.
  if (isPublic()) {
    if (pathname === "/robots.txt") return NextResponse.rewrite(new URL("/api/robots", req.url));
    if (pathname === "/login") return NextResponse.redirect(new URL("/", req.url));
    return pass(req);
  }

  // The Notion sync and the report scripts have a token, not the site cookie. The endpoint checks the token itself.
  const ownAuth = pathname === "/api/admin/reports" && (req.headers.get("authorization") ?? "").startsWith("Bearer ");

  if (!PUBLIC_PATHS.has(pathname) && !ownAuth) {
    const ok = await verifyToken(
      { AUTH_SECRET: process.env.AUTH_SECRET, SITE_PASSWORD: process.env.SITE_PASSWORD },
      req.cookies.get(COOKIE.session)?.value,
    );
    if (!ok) {
      if (pathname.startsWith("/api/")) {
        return withNoIndex(NextResponse.json({ error: "unauthorized" }, { status: 401 }));
      }
      const url = req.nextUrl.clone();
      url.pathname = "/login";
      url.search = pathname === "/" && !search ? "" : `?next=${encodeURIComponent(pathname + search)}`;
      return withNoIndex(NextResponse.redirect(url));
    }
  }
  return withNoIndex(pass(req));
}

/**
 * Lets the request through, telling the page which language ?lang= asks for, and saves it so the links the
 * visitor follows next stay in that language. A visitor's own copy of the header is dropped.
 */
function pass(req: NextRequest) {
  const lang = req.nextUrl.searchParams.get("lang");
  const headers = new Headers(req.headers);
  headers.delete(LANG_HEADER);
  if (isLocale(lang)) headers.set(LANG_HEADER, lang);
  const res = NextResponse.next({ request: { headers } });
  const prefetch = req.headers.has("next-router-prefetch") || req.headers.has("next-router-segment-prefetch")
    || req.headers.get("purpose") === "prefetch" || req.headers.get("sec-purpose")?.includes("prefetch");
  // Next strips its routing headers before invoking the proxy. Fetch Metadata still distinguishes a
  // browser document navigation from background requests, including RSC and speculative prefetch.
  const destination = req.headers.get("sec-fetch-dest");
  if (isLocale(lang) && !prefetch && (destination === null || destination === "document")) {
    res.cookies.set(COOKIE.lang, lang, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  }
  return res;
}

function withNoIndex(res: NextResponse) {
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export const config = {
  // Everything except Next static assets and public files with an extension (icons, fonts, robots.txt).
  // robots.txt is listed on its own so public mode can serve the indexable version.
  matcher: ["/robots.txt", "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|woff2?)$).*)"],
};
