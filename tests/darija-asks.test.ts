import { describe, expect, it, vi } from "vitest";
import { topicGate } from "@/lib/topic-gate";

vi.mock("server-only", () => ({}));
const { instantSearch } = await import("@/lib/instant");

const search = (q: string) => instantSearch(q, "dz", new Headers(), "", { in: "dz", wilaya: "Oran" });

describe("everyday Darija, Arabic and Arabizi questions", () => {
  it.each([
    "نحب ندير بيرمي",
    "ضاعلي البيرمي",
    "rani habit ndir bermi",
    "ضاعتلي الشيفا",
    "نحب نخرج لاكسيت",
    "الدفتر العائلي ضاع",
    "kart griz ta3 tomobil",
  ])("is not refused as off topic: %s", (q) => {
    expect(topicGate(q)).toEqual({ ok: true });
  });

  it.each([
    ["kifach nkherej chahadat el milad", "birth-12s"],
    ["khdma nationale sursis kifach", "national-service"],
  ])("finds the guide: %s", (q, slug) => {
    expect(search(q).guides.map((g) => g.slug)).toContain(slug);
  });

  it.each(["نحب ندير بيرمي", "lkart gris kifach"])("finds official pages: %s", (q) => {
    expect(search(q).pages.length).toBeGreaterThan(0);
  });
});
