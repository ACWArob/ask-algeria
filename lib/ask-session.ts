import type { Locale } from "@/lib/i18n";
import type { InstantResult } from "@/lib/instant";
import type { AskMeta } from "@/lib/types";

/** One question and what came back, as the Ask page shows it. */
export interface SavedTurn {
  id: number;
  /** "search": free results from official pages (no AI). "ai": a written answer from Claude. */
  kind: "search" | "ai";
  results?: InstantResult | null;
  /** Place picked from the results' chips ("France", "Lyon"): narrows the search and tells later answers where they live. */
  place?: string;
  /** Page language when the written answer was asked: after a language switch the page offers to ask again. */
  lang?: Locale;
  question: string;
  meta: AskMeta | null;
  answer: string;
  status: "loading" | "streaming" | "done" | "error";
  error: string | null;
  feedback: "up" | "down" | null;
}

/**
 * The conversation lives in sessionStorage: this tab only, gone when the tab closes, never sent to us. It survives a
 * refresh, Back, and a language switch. Questions are already redacted (ID/phone/card numbers) when asked.
 */
export const CHAT_KEY = "aa_chat";
const VERSION = 1;

/** A written answer that failed: no half answer on screen; the free results it was asked from (if any) come back. */
export function settleFailed(t: SavedTurn, error: string): SavedTurn {
  return { ...t, status: "error", error, answer: "", ...(t.results ? { kind: "search" as const } : {}) };
}

/**
 * A turn stopped by the next question: keeps what it has. A written answer with no text yet goes back to the free
 * results it was asked from, never a blank turn.
 */
export function settleInterrupted(t: SavedTurn, error: string): SavedTurn {
  if (t.answer) return { ...t, status: "done" };
  return t.results ? { ...t, status: "done", kind: "search" } : { ...t, status: "error", error };
}

/** Value to store, or null when there is nothing to keep (remove the key). */
export function saveChat(turns: SavedTurn[]): string | null {
  return turns.length ? JSON.stringify({ v: VERSION, turns }) : null;
}

const isTurn = (x: unknown): x is SavedTurn => {
  const t = x as SavedTurn;
  return (
    typeof t === "object" && t !== null &&
    Number.isInteger(t.id) && (t.kind === "search" || t.kind === "ai") &&
    typeof t.question === "string" && typeof t.answer === "string" &&
    ["loading", "streaming", "done", "error"].includes(t.status)
  );
};

/** Turns read back from storage. One cut off mid-answer by the reload becomes an error (`interrupted`). */
export function loadChat(raw: string | null, interrupted: string): SavedTurn[] | null {
  if (!raw) return null;
  let v: { v?: unknown; turns?: unknown };
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (v?.v !== VERSION || !Array.isArray(v.turns) || !v.turns.length || !v.turns.every(isTurn)) return null;
  return (v.turns as SavedTurn[]).map((t) => (t.status === "loading" || t.status === "streaming" ? settleFailed(t, interrupted) : t));
}
