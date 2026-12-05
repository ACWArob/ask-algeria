import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy as middleware } from "@/proxy";
import { isPublic, robotsTxt } from "@/lib/site";
import sitemap from "@/app/sitemap";
import { LEGAL_STRINGS } from "@/lib/i18n-legal";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("public vs private site", () => {
  it("is private unless PUBLIC_SITE is set", () => {
    expect(isPublic({})).toBe(false);
    expect(isPublic({ PUBLIC_SITE: "0" })).toBe(false);
    expect(isPublic({ PUBLIC_SITE: "1" })).toBe(true);
    expect(robotsTxt(false)).toContain("Disallow: /\n");
    expect(robotsTxt(true)).toMatch(/Allow: \/\n[\s\S]*Sitemap: https:\/\/www\.algeriagov\.online\/sitemap\.xml/);
  });

  it("private: pages need the password and say noindex; no sitemap", async () => {
    delete process.env.PUBLIC_SITE;
    process.env.SITE_PASSWORD = "pw-test";
    const r = await middleware(new NextRequest("https://www.algeriagov.online/prepare"));
    expect(r.status).toBe(307);
    expect(r.headers.get("location")).toContain("/login");
    expect(r.headers.get("x-robots-tag")).toContain("noindex");
    expect(sitemap()).toEqual([]);
  });

  it("public: no password, no noindex, robots.txt from the API, /login goes home, sitemap lists pages", async () => {
    process.env.PUBLIC_SITE = "1";
    const page = await middleware(new NextRequest("https://www.algeriagov.online/prepare"));
    expect(page.status).toBe(200);
    expect(page.headers.get("x-robots-tag")).toBeNull();
    const robots = await middleware(new NextRequest("https://www.algeriagov.online/robots.txt"));
    expect(robots.headers.get("x-middleware-rewrite")).toContain("/api/robots");
    const login = await middleware(new NextRequest("https://www.algeriagov.online/login"));
    expect(login.headers.get("location")).toBe("https://www.algeriagov.online/");
    const urls = sitemap().map((x) => x.url);
    expect(urls).toContain("https://www.algeriagov.online/services/passport");
    expect(urls.some((u) => u.includes("/embassies/"))).toBe(true);
  });
});

describe("legal page strings", () => {
  const shape = (o: unknown): unknown =>
    Array.isArray(o) ? o.length : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, shape(v)])) : typeof o;
  it("same keys and item counts in all four languages, independence stated, no em dashes", () => {
    const en = shape(LEGAL_STRINGS.en);
    for (const l of ["fr", "ar", "dz"] as const) expect(shape(LEGAL_STRINGS[l]), l).toEqual(en);
    for (const l of ["en", "fr", "ar", "dz"] as const) {
      expect(JSON.stringify(LEGAL_STRINGS[l])).not.toContain("\u2014");
      expect(JSON.stringify(LEGAL_STRINGS[l])).not.toContain("—");
      expect(LEGAL_STRINGS[l].notice.body[2]).toContain("Vercel");
    }
  });
});

describe("footer credit", () => {
  it("credits Ask Pakistan in every language", async () => {
    for (const l of ["en", "fr", "ar", "dz"]) {
      const d = (await import(`@/lib/i18n/${l}.json`)).default;
      expect(d.ask.inspired, l).toBeTruthy();
    }
  });
});

describe("old Vercel address", () => {
  it("sends ask-algeria.vercel.app to www.algeriagov.online, keeping the path", async () => {
    for (const pub of ["1", undefined]) {
      if (pub) process.env.PUBLIC_SITE = pub;
      else delete process.env.PUBLIC_SITE;
      const r = await middleware(new NextRequest("https://ask-algeria.vercel.app/about?x=1"));
      expect(r.status).toBe(308);
      expect(r.headers.get("location")).toBe("https://www.algeriagov.online/about?x=1");
    }
  });

  it("leaves the real domain and preview deployments alone", async () => {
    process.env.PUBLIC_SITE = "1";
    expect((await middleware(new NextRequest("https://www.algeriagov.online/about"))).status).toBe(200);
    expect((await middleware(new NextRequest("https://ask-algeria-git-main-acwarob.vercel.app/about"))).status).toBe(200);
  });
});

describe("languages for search engines", () => {
  it("?lang= picks the page language for that request and remembers it", async () => {
    process.env.PUBLIC_SITE = "1";
    const r = await middleware(new NextRequest("https://www.algeriagov.online/services/passport?lang=ar"));
    expect(r.headers.get("x-middleware-request-x-ask-lang")).toBe("ar");
    expect(r.headers.get("x-middleware-request-x-ask-path")).toBe("/services/passport");
    expect(r.cookies.get("aa_lang")?.value).toBe("ar");
    const bad = await middleware(new NextRequest("https://www.algeriagov.online/?lang=xx"));
    expect(bad.headers.get("x-middleware-request-x-ask-lang")).toBeNull();
  });

  it("every page has a self canonical and hreflang links for the four languages", async () => {
    const { alternatesFor } = await import("@/lib/seo");
    expect(alternatesFor("/services/passport", null)).toEqual({
      canonical: "/services/passport",
      languages: { en: "/services/passport?lang=en", fr: "/services/passport?lang=fr", ar: "/services/passport?lang=ar", arq: "/services/passport?lang=dz", "x-default": "/services/passport" },
    });
    expect(alternatesFor("/", "fr").canonical).toBe("/?lang=fr");
  });

  it("the public sitemap lists each page's language versions", () => {
    process.env.PUBLIC_SITE = "1";
    const home = sitemap().find((e) => e.url === "https://www.algeriagov.online/");
    expect(home?.alternates?.languages).toMatchObject({ ar: "https://www.algeriagov.online/?lang=ar", arq: "https://www.algeriagov.online/?lang=dz" });
  });
});
