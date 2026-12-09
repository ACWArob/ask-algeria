export const ERROR_MARK = "\u0000ERROR";
/** Sent by /api/translate after a result that hit the length limit. */
export const TRUNCATED_MARK = "\u0000TRUNCATED";
/** Sent by /api/ask before a "written answers are paused" notice that starts after the meta line. */
export const PAUSE_MARK = "\u0000PAUSED";

/** The written answer is a "paused" notice (spending guard, no credit): the page keeps the free results. */
export function isPausedReply(full: string): boolean {
  if (full.includes(PAUSE_MARK)) return true;
  const nl = full.indexOf("\n");
  if (nl === -1) return false;
  try {
    return (JSON.parse(full.slice(0, nl)) as { paused?: unknown }).paused === true;
  } catch {
    return false;
  }
}

/** The reply's first line, when it is ours: anything else (a network's sign-in page) must not be shown as an answer. */
export function replyMeta<T = { type: "meta"; chips?: string[] }>(full: string): T | null {
  const nl = full.indexOf("\n");
  if (nl === -1) return null;
  try {
    const meta = JSON.parse(full.slice(0, nl)) as { type?: unknown } | null;
    return meta?.type === "meta" ? (meta as T) : null;
  } catch {
    return null;
  }
}

/** An error mark, or nothing to show (empty, cut off, not our reply): say so instead of leaving a blank answer. */
export function isFailedReply(full: string): boolean {
  if (full.includes(ERROR_MARK)) return true;
  const meta = replyMeta(full);
  if (!meta) return true;
  return !full.slice(full.indexOf("\n") + 1).replace(PAUSE_MARK, "").trim() && !meta.chips?.length;
}

/** Rejects if `p` has not settled in `ms`: a blocked BotID script can leave a POST /api/ask waiting forever. */
export function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    p.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Reads a fetch Response body as text chunks. */
export async function readStream(res: Response, onText: (full: string) => void, signal?: AbortSignal): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let full = "";
  for (;;) {
    if (signal?.aborted) {
      await reader.cancel();
      break;
    }
    const { done, value } = await reader.read();
    if (done) break;
    full += dec.decode(value, { stream: true });
    onText(full);
  }
  full += dec.decode();
  onText(full);
  return full;
}
