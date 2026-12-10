import { describe, expect, it } from "vitest";
import { loadChat, saveChat, settleFailed, settleInterrupted, type SavedTurn } from "@/lib/ask-session";

const done: SavedTurn = {
  id: 3, kind: "ai", lang: "fr", question: "et pour mon fils ?", place: "Lyon",
  meta: { type: "meta", answerLang: "fr", detectedLang: "fr", sources: [], redactedServer: 0 },
  answer: "Pour un mineur…", status: "done", error: null, feedback: "up",
  results: { guides: [], pages: [] },
};

describe("conversation kept in this tab (sessionStorage)", () => {
  it("a saved conversation comes back after a refresh, Back or a language switch", () => {
    const back = loadChat(saveChat([done]), "x");
    expect(back).toEqual([done]);
  });

  it("nothing to keep: no stored value", () => {
    expect(saveChat([])).toBeNull();
  });

  it("an answer cut off by the refresh is not shown as if complete", () => {
    const streaming: SavedTurn = { ...done, id: 4, status: "streaming", answer: "Pour un mi" };
    const loading: SavedTurn = { ...done, id: 5, kind: "search", status: "loading", answer: "", results: null };
    const [a, b] = loadChat(saveChat([streaming, loading]), "Interrupted")!;
    // Had free results: back to them, without the half answer.
    expect(a).toMatchObject({ kind: "search", status: "error", answer: "", error: "Interrupted" });
    expect(b).toMatchObject({ status: "error", answer: "", error: "Interrupted" });
  });

  it("bad or foreign values are ignored", () => {
    expect(loadChat(null, "x")).toBeNull();
    expect(loadChat("{not json", "x")).toBeNull();
    expect(loadChat(JSON.stringify({ v: 1, turns: [{ id: "a" }] }), "x")).toBeNull();
    expect(loadChat(JSON.stringify([done]), "x")).toBeNull();
  });
});

describe("a failed written answer", () => {
  it("drops its partial text, with or without free results", () => {
    expect(settleFailed({ ...done, results: null, status: "streaming" }, "Oops")).toMatchObject({ status: "error", answer: "", error: "Oops", kind: "ai" });
    expect(settleFailed({ ...done, status: "streaming" }, "Oops")).toMatchObject({ status: "error", answer: "", kind: "search" });
  });
});

describe("ask again in the new page language", () => {
  it("keepLang answers in the page language, not the question's", async () => {
    const { chooseAnswerLang } = await import("@/lib/detect");
    const q = "Comment renouveler mon passeport à Lyon ?";
    expect(chooseAnswerLang("en", "fr", q)).toBe("fr");
    expect(chooseAnswerLang("en", "fr", q, true)).toBe("en");
  });
});

describe("a follow-up sent while a written answer is loading", () => {
  it("brings back the free results it was asked from, never a blank turn", () => {
    expect(settleInterrupted({ ...done, status: "loading", answer: "" }, "x")).toMatchObject({ kind: "search", status: "done" });
  });
  it("keeps text already on screen, and says so when there is nothing", () => {
    expect(settleInterrupted({ ...done, status: "streaming" }, "x")).toMatchObject({ kind: "ai", status: "done", answer: done.answer });
    expect(settleInterrupted({ ...done, status: "loading", answer: "", results: null }, "x")).toMatchObject({ status: "error", error: "x" });
  });
});
