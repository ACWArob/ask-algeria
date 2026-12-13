/** QA r2-16 / r2-10: the London consulate's old site returns 403/404; its booking link and 44 source links were dead. */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
vi.mock("server-only", () => ({}));
import { MISSIONS, missionHosts } from "@/lib/missions";
import { missionRecords } from "@/lib/mission-page";

const london = () => MISSIONS.find((m) => m.id === "cglondon")!;
const corpus = JSON.parse(readFileSync("data/corpus.json", "utf8")) as { id: string; url: string; domain: string; extraction?: string; text: string; title: string; lang: string; topic: string; fetched: string }[];

describe("London consulate links", () => {
  it("uses its live official site, not the retired one, as website and source", () => {
    expect(london().website).toBe("https://cglondon.mfa.gov.dz/");
    expect(london().source_url).toMatch(/^https:\/\/cglondon\.mfa\.gov\.dz\//);
  });
  it("shows no booking link rather than a dead one", () => {
    expect(london().appointment_url).toBe("");
    expect(london().note).toMatch(/\+44 20 7594 0157/);
  });
  it("the old host is still recognised as London's (saved pages stay citable) but its dead pages are not listed", () => {
    expect(missionHosts(london())).toContain("algerian-consulate.org.uk");
    const listed = missionRecords(london(), corpus as never);
    expect(listed.length).toBeGreaterThan(5);
    expect(listed.every((r) => r.domain.replace(/^www\./, "") === "cglondon.mfa.gov.dz")).toBe(true);
  });
});

describe("London in the home 'Your office' card (QA final re-check H1)", () => {
  it("detects London with the live site first, and keeps the old host only for saved pages", async () => {
    const { detectPost } = await import("@/lib/posts");
    const p = detectPost("I live in London");
    expect(p?.site).toBe("https://cglondon.mfa.gov.dz");
    expect(p?.domains[0]).toBe("cglondon.mfa.gov.dz");
  });
});
