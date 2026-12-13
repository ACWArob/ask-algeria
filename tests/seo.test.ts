import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import sitemap from "@/app/sitemap";
import { getDict, LOCALES, pickLocale } from "@/lib/i18n";
import { GUIDES } from "@/lib/guides";
import { MISSIONS } from "@/lib/missions";
import { SOURCES, sourceName } from "@/lib/sources";
import {
  alternatesFor, breadcrumbJsonLd, canonicalUrl, clip, jsonLd, LANG_HEADER, languageAlternates, pageMetadata, siteJsonLd, withoutLangParam,
} from "@/lib/seo";

const SITE = "https://www.algeriagov.online";
const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("language URLs", () => {
  it("lists en, fr, ar and an x-default for a page", () => {
    expect(languageAlternates("/about")).toEqual({
      en: `${SITE}/about?lang=en`,
      fr: `${SITE}/about?lang=fr`,
      ar: `${SITE}/about?lang=ar`,
      "x-default": `${SITE}/about`,
    });
  });

  it("each language URL is its own canonical; hreflang holds only valid language codes", () => {
    for (const l of ["en", "fr", "ar", "dz"] as const) expect(canonicalUrl("/about", l)).toBe(`${SITE}/about?lang=${l}`);
    expect(canonicalUrl("/about")).toBe(`${SITE}/about`);
    expect(alternatesFor("/", "fr").canonical).toBe("/?lang=fr");
    expect(Object.keys(alternatesFor("/", null).languages)).toEqual(["en", "fr", "ar", "x-default"]);
  });

  it("the URL's language beats the cookie, then the browser, then French", () => {
    expect(pickLocale({ url: "ar", cookie: "en", acceptLanguage: "fr-FR" })).toBe("ar");
    expect(pickLocale({ url: "xx", cookie: "en", acceptLanguage: "ar" })).toBe("en");
    expect(pickLocale({ acceptLanguage: "AR-DZ,ar;q=0.9" })).toBe("ar");
    expect(pickLocale({ acceptLanguage: "en-GB" })).toBe("en");
    expect(pickLocale({})).toBe("fr");
  });

  it("choosing a language drops ?lang= so the choice can take effect, and keeps everything else", () => {
    expect(withoutLangParam(`${SITE}/prepare?lang=ar&p=passport#top`)).toBe("/prepare?p=passport#top");
    expect(withoutLangParam(`${SITE}/about?lang=en`)).toBe("/about");
    expect(withoutLangParam(`${SITE}/about`)).toBeNull();
  });
});

describe("proxy passes ?lang= to the page", () => {
  const forwarded = `x-middleware-request-${LANG_HEADER}`;

  it("public: sets the request header and remembers the language", async () => {
    process.env.PUBLIC_SITE = "1";
    const r = await proxy(new NextRequest(`${SITE}/about?lang=ar`));
    expect(r.headers.get(forwarded)).toBe("ar");
    expect(r.cookies.get("aa_lang")?.value).toBe("ar");
  });

  it("keeps the selected language when Next prefetches an English link", async () => {
    process.env.PUBLIC_SITE = "1";
    const r = await proxy(new NextRequest(`${SITE}/about?lang=en`, {
      headers: { cookie: "aa_lang=fr", "next-router-prefetch": "1" },
    }));
    expect(r.headers.get(forwarded)).toBe("en");
    expect(r.cookies.get("aa_lang")).toBeUndefined();
  });

  it("ignores unknown values and a header sent by the visitor", async () => {
    process.env.PUBLIC_SITE = "1";
    for (const url of [`${SITE}/about`, `${SITE}/about?lang=<x>`]) {
      const r = await proxy(new NextRequest(url, { headers: { [LANG_HEADER]: "ar" } }));
      expect(r.headers.get(forwarded)).toBeNull();
      expect(r.headers.get("x-middleware-override-headers") ?? "").not.toContain(LANG_HEADER);
      expect(r.cookies.get("aa_lang")).toBeUndefined();
    }
  });

  it("private: still asks for the password and keeps ?lang= for afterwards", async () => {
    delete process.env.PUBLIC_SITE;
    process.env.SITE_PASSWORD = "pw-test";
    const r = await proxy(new NextRequest(`${SITE}/about?lang=ar`));
    expect(r.status).toBe(307);
    expect(r.headers.get("location")).toContain(encodeURIComponent("/about?lang=ar"));
    const home = await proxy(new NextRequest(`${SITE}/?lang=ar`));
    expect(home.headers.get("location")).toContain(encodeURIComponent("/?lang=ar"));
    expect((await proxy(new NextRequest(`${SITE}/`))).headers.get("location")).toBe(`${SITE}/login`);
  });
});

describe("page metadata", () => {
  const meta = pageMetadata({ path: "/about", title: "About", description: "What this is.", locale: "fr", urlLang: "fr" });

  it("has canonical, hreflang and a link preview that says the site is independent", () => {
    expect(meta.alternates).toEqual(alternatesFor("/about", "fr"));
    expect(meta.openGraph).toMatchObject({ url: `${SITE}/about?lang=fr`, locale: "fr_FR", siteName: "Ask Algeria" });
    expect(String(meta.openGraph?.title)).toContain(getDict("fr").strip.independent);
    expect(meta.title).toBe("About");
  });

  it.each(["en", "fr", "ar"] as const)("uses a large share image on homes and guides in %s", (locale) => {
    for (const path of ["/", "/services/passport"]) {
      const page = pageMetadata({ path, title: "Passport", description: "Description", locale, urlLang: locale });
      expect(page.openGraph).toMatchObject({
        url: `${SITE}${path}?lang=${locale}`,
        images: [{ url: `${SITE}/social-preview.png`, width: 1200, height: 630 }],
      });
      expect(page.twitter).toMatchObject({
        card: "summary_large_image",
        images: [{ url: `${SITE}/social-preview.png` }],
      });
    }
  });

  it("the home title is complete on its own", () => {
    const home = pageMetadata({ path: "/", title: "Answers", description: "d", locale: "en", home: true });
    expect(home.title).toEqual({ absolute: "Ask Algeria · Answers" });
  });

  it("clips long descriptions at a word, never past the limit", () => {
    const long = "passport renewal ".repeat(30);
    const out = clip(long, 160);
    expect(out.length).toBeLessThanOrEqual(160);
    expect(out.endsWith("…")).toBe(true);
    expect(out).toMatch(/(passport|renewal)…$/);
    expect(clip("Short.", 160)).toBe("Short.");
  });

  it("every language has its own title and description for every page", () => {
    const keys = Object.keys(getDict("en").seo).sort();
    for (const l of LOCALES) {
      const seo = getDict(l).seo;
      expect(Object.keys(seo).sort(), l).toEqual(keys);
      for (const [k, v] of Object.entries(seo)) expect(v.trim().length, `${l}.${k}`).toBeGreaterThan(10);
      expect(seo.mission, l).toContain("{name}");
    }
    for (const k of keys) expect(new Set(["en", "fr", "ar"].map((l) => getDict(l as "en").seo[k as "home"])).size, k).toBe(3);
  });
});

describe("structured data", () => {
  it("cannot break out of its script tag", () => {
    const out = jsonLd({ name: "</script><script>alert(1)</script>" });
    expect(out).not.toContain("<");
    expect(JSON.parse(out).name).toContain("</script>");
  });

  it("describes the site as an independent website, not a government body", () => {
    const d = siteJsonLd("en");
    expect(d).toMatchObject({ "@type": "WebSite", url: `${SITE}/`, inLanguage: "en" });
    expect(d.description).toContain(getDict("en").strip.independent);
    expect(JSON.stringify(d)).not.toContain("Government");
  });

  it("breadcrumbs use the language's own URLs", () => {
    const d = breadcrumbJsonLd([["Ask", "/"], ["AADL", "/services/aadl"]], "ar");
    expect(d.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "Ask", item: `${SITE}/?lang=ar` },
      { "@type": "ListItem", position: 2, name: "AADL", item: `${SITE}/services/aadl?lang=ar` },
    ]);
  });
});

describe("sitemap", () => {
  it("lists every page in each language with the same hreflang set", () => {
    process.env.PUBLIC_SITE = "1";
    const entries = sitemap();
    const urls = entries.map((e) => e.url);
    expect(new Set(urls).size).toBe(urls.length);
    for (const path of ["/", "/about", ...Object.keys(GUIDES).map((s) => `/services/${s}`)]) {
      for (const url of Object.values(languageAlternates(path))) {
        expect(urls).toContain(url);
        expect(entries.find((e) => e.url === url)?.alternates?.languages).toEqual(languageAlternates(path));
      }
    }
    expect(urls.some((u) => u.includes("/login") || u.includes("/api/"))).toBe(false);
  });

  it("dates consulate pages with the day their source was checked", () => {
    process.env.PUBLIC_SITE = "1";
    const m = MISSIONS.find((x) => x.id && x.checked)!;
    expect(sitemap().find((e) => e.url === `${SITE}/embassies/${m.id}`)?.lastModified).toBe(m.checked);
  });
});

describe("directory names", () => {
  it("every official site has a name in every language (a blank one makes an unlabelled link)", () => {
    for (const s of SOURCES) for (const l of LOCALES) expect(sourceName(s, l).trim(), `${s.url} ${l}`).not.toBe("");
  });
});

describe("404 pages", () => {
  it("both 404s set their title through metadata (a <title> in the body loses to the layout's)", async () => {
    vi.resetModules();
    vi.doMock("@/lib/i18n/server", () => ({ getLocale: async () => "fr" }));
    for (const f of ["@/app/not-found", "@/app/(site)/not-found"]) {
      const m = (await import(f)) as { generateMetadata?: () => Promise<{ title?: unknown }> };
      expect(m.generateMetadata, f).toBeTypeOf("function");
      expect((await m.generateMetadata!()).title, f).toEqual({ absolute: "Page introuvable · Ask Algeria" });
    }
    vi.doUnmock("@/lib/i18n/server");
  });
});
