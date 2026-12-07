import { describe, expect, it } from "vitest";
import { readGeo } from "@/lib/posts";

const nfGeo = (country: string, city: string) => Buffer.from(JSON.stringify({ city, country: { code: country } })).toString("base64");

describe("connection location only from the platform's own headers", () => {
  it("on Vercel, a client-sent Netlify or Cloudflare header is ignored", () => {
    const spoofed = new Headers({ "x-nf-geo": nfGeo("FR", "Lyon"), "x-vercel-ip-country": "US", "x-vercel-ip-city": "Boulder" });
    expect(readGeo(spoofed, { VERCEL: "1" })?.country).toBe("US");
    expect(readGeo(new Headers({ "x-nf-geo": nfGeo("FR", "Lyon") }), { VERCEL: "1" })).toBeNull();
    expect(readGeo(new Headers({ "cf-ipcountry": "FR", "x-country": "FR" }), { VERCEL: "1" })).toBeNull();
  });
  it("on Netlify, a client-sent Vercel header is ignored", () => {
    expect(readGeo(new Headers({ "x-vercel-ip-country": "US" }), { NETLIFY: "true" })).toBeNull();
    expect(readGeo(new Headers({ "x-nf-geo": nfGeo("DZ", "Oran") }), { NETLIFY: "true" })?.city).toBe("Oran");
  });
});
