import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "@/components/Markdown";

// A translated document is the visitor's own text: nothing in square brackets is ours to delete.
describe("translated document rendering", () => {
  const text = "Born in [illegible], number [removed], at the commune [Commune d'Oran]. Article [1].";
  const html = renderToStaticMarkup(createElement(Markdown, { text, document: true }));

  it("keeps [illegible], [removed], original-language names and numbered brackets", () => {
    for (const part of ["[illegible]", "[removed]", "[Commune d&#x27;Oran]", "[1]"]) expect(html).toContain(part);
  });

  it("written answers still drop stray tags and turn [1] into a source mark", () => {
    const answer = renderToStaticMarkup(createElement(Markdown, { text: "Pay the fee [social-protection] [1]." }));
    expect(answer).not.toContain("social-protection");
    expect(answer).toContain("<sup");
  });
});
