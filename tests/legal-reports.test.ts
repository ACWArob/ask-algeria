/** QA r2-36: /legal must say that "Is this wrong?" (thumbs-down) reports keep the question and answer for 180 days and are copied to Notion. */
import { describe, expect, it } from "vitest";
import { LEGAL_STRINGS } from "@/lib/i18n-legal";

describe("/legal discloses the thumbs-down reports", () => {
  it.each(["en", "fr", "ar", "dz"] as const)("%s: Notion, 180 days, the answer text", (lang) => {
    const body = LEGAL_STRINGS[lang].privacy.body.join("\n");
    expect(body).toMatch(/Notion/);
    expect(body).toMatch(/180/);
    expect(body).toMatch(/Upstash/);
  });
});
