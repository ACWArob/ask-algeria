/**
 * Reads a JSON request body of at most `max` bytes. Bodies are small (a question, a short context); anything bigger
 * is refused before it is parsed, so a 4 MB "question" can't tie up a server. Throws BodyTooLarge or SyntaxError.
 */
export class BodyTooLarge extends Error {}

export async function readText(req: Request, max: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > max) throw new BodyTooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > max) {
        void reader.cancel().catch(() => {});
        throw new BodyTooLarge();
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}
export async function readJson<T = unknown>(req: Request, max: number): Promise<T> {
  const v: unknown = JSON.parse(await readText(req, max));
  // Every route expects an object; `null`, arrays and plain values would crash on `body.question`.
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new SyntaxError("JSON body must be an object");
  return v as T;
}

/** The error response for a body that couldn't be read. */
export const bodyError = (e: unknown) => (e instanceof BodyTooLarge ? { error: "too_large", status: 413 } : { error: "bad_json", status: 400 });
