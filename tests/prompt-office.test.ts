import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { answerSystemPrompt } = await import("@/lib/prompts");
const { resolveWhere } = await import("@/lib/where");

describe("the answer prompt names the person's real office", () => {
  it("has no example place the model can copy (live: a Lyon answer began 'Colorado is covered by… San Francisco')", () => {
    const post = resolveWhere({ in: "abroad", country: "France", city: "Lyon" })!;
    const system = answerSystemPrompt("en", "", { post });
    expect(system).toContain(`"${post.place} is covered by the ${post.post}."`);
    expect(system).not.toMatch(/Colorado|San Francisco consulate|consulat de Paris|Paris consulate|القنصلية في باريس|تاع باريس/);
  });
});
