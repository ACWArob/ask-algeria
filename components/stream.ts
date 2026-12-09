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
