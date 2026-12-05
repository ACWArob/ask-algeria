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

describe("office sentence in the answer language", () => {
  it("is built per language", async () => {
    const { officeSentence } = await import("@/lib/prompts");
    expect(officeSentence("fr", "Lyon", "Consulate General of Algeria in Lyon")).toBe("Pour Lyon, le poste compétent est : Consulat général d'Algérie à Lyon.");
    expect(officeSentence("ar", "Lyon", "Embassy of Algeria in Paris")).toBe("Lyon تابعة لـسفارة الجزائر في Paris.");
    expect(officeSentence("en", "Colorado", "Consulate General of Algeria in San Francisco")).toBe("Colorado is covered by the Consulate General of Algeria in San Francisco.");
  });
});
