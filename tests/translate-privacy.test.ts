import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/lib/i18n/en.json";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/i18n/server", () => ({ getLocale: async () => "en" }));
vi.mock("@/lib/seo-page", () => ({ pageMeta: async () => ({}) }));

afterEach(() => vi.unstubAllEnvs());

async function page() {
  const { default: TranslatePage } = await import("@/app/(site)/translate/page");
  return renderToStaticMarkup(createElement("div", null, await TranslatePage())).replace(/&#x27;/g, "'");
}

// The notice under the form must name everyone the pasted text can be sent to.
describe("translate privacy notice", () => {
  it("names only Anthropic while no other model is switched on", async () => {
    vi.stubEnv("AI_PRIMARY_PROVIDER", "off");
    const html = await page();
    expect(html).toContain(en.translate.privacy);
    expect(html).not.toContain("OpenRouter");
  });

  it("says pasted text may go through OpenRouter when that step is on", async () => {
    vi.stubEnv("AI_PRIMARY_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "unit-test-key");
    vi.stubEnv("AI_PRIMARY_STEPS", "translate");
    expect(await page()).toContain(en.translate.privacyPasted);
  });
});
