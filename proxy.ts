import { NextResponse, type NextRequest } from "next/server";
import { verifyToken } from "@/lib/auth";
import { COOKIE } from "@/lib/config";
import { isPublic, SITE_URL } from "@/lib/site";

// /api/health is for the uptime monitor: no password, nothing private in it.
const PUBLIC_PATHS = new Set(["/login", "/api/login", "/robots.txt", "/api/health"]);

/** Next 16 "proxy" (was middleware.ts): the password gate, robots.txt in public mode and the noindex header. */
export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  // We only use www.algeriagov.online: the old Vercel address forwards there (preview deployments keep their own).
  if (req.nextUrl.hostname === "ask-algeria.vercel.app") return NextResponse.redirect(`${SITE_URL}${pathname}${search}`, 308);

  // Public launch (PUBLIC_SITE=1): no password, indexable, robots.txt from /api/robots, no login page.
  if (isPublic()) {
    if (pathname === "/robots.txt") return NextResponse.rewrite(new URL("/api/robots", req.url));
    if (pathname === "/login") return NextResponse.redirect(new URL("/", req.url));
    return pass(req);
  }

  if (!PUBLIC_PATHS.has(pathname)) {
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
      url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
      return withNoIndex(NextResponse.redirect(url));
    }
  }
  return withNoIndex(pass(req));
}

/**
 * Carry on to the page. `?lang=xx` (one URL per language, for search engines) picks the language for this request
 * via the x-ask-lang header and is remembered in the language cookie; x-ask-path lets the page build its canonical.
 */
function pass(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set("x-ask-path", req.nextUrl.pathname);
  const lang = req.nextUrl.searchParams.get("lang");
  const ok = lang && /^(en|fr|ar|dz)$/.test(lang);
  if (ok) headers.set("x-ask-lang", lang);
  else headers.delete("x-ask-lang");
  const res = NextResponse.next({ request: { headers } });
  if (ok) res.cookies.set(COOKIE.lang, lang, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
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
