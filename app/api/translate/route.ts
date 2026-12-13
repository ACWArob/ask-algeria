import { NextResponse } from "next/server";
import type Anthropic from "@anthropic-ai/sdk";
import { LIMITS, MODELS, isMock } from "@/lib/config";
import { isLocale, type Locale } from "@/lib/i18n";
import { redact } from "@/lib/redact";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { translateSystemPrompt } from "@/lib/prompts";
import { anthropic } from "@/lib/llm";
import { mockTranslation, streamText } from "@/lib/mock";
import { acquireSlot, allowAi, fileTokenBound, pdfAllowed, pdfPageCount, registerPrice, reserveAiCall, textTokenBound, unbilledRejection, type Usage } from "@/lib/spend";
import { callPrimary, primaryCoolingDown, primaryFor, PrimaryError } from "@/lib/primary";
import { checkTranslation } from "@/lib/answer-check";
import { untag } from "@/lib/prompts";
import { aiBlockedNow, noteAiError, noteAiOk } from "@/lib/health";
import { count } from "@/lib/metrics";
import { looksLike } from "@/lib/upload";
import { isBotRequest } from "@/lib/botid";
import { documentGate } from "@/lib/topic-gate";

/** Longer PDFs cost much more (each page is billed as text + image); ask people to send only the pages they need. */
const MAX_PDF_PAGES = Number(process.env.TRANSLATE_MAX_PDF_PAGES) || 10;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

/** Accepts multipart/form-data: text?, file?, target (en|fr|ar|dz), mode (full|summary). Streams Markdown. Nothing is stored. */
export async function POST(req: Request) {
  const rl = rateLimit(`tr:${clientIp(req.headers)}`, 10);
  if (!rl.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });

  // Refuse an oversized upload from its declared size, before the whole body is read into memory.
  if (Number(req.headers.get("content-length") ?? 0) > LIMITS.uploadMaxBytes + 64_000) return NextResponse.json({ error: "too_large" }, { status: 413 });
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "bad_form" }, { status: 400 });
  }
  const target: Locale = isLocale(form.get("target")) ? (form.get("target") as Locale) : "fr";
  const mode = form.get("mode") === "full" ? "full" : "summary";
  const rawText = typeof form.get("text") === "string" ? String(form.get("text")).trim() : "";
  const file = form.get("file");

  const content: Anthropic.ContentBlockParam[] = [];
  const hasFile = file instanceof File && file.size > 0;
  let fileInfo: { kind: "pdf" | "image"; pages: number } | null = null;
  if (hasFile) {
    if (file.size > LIMITS.uploadMaxBytes) return NextResponse.json({ error: "too_large" }, { status: 413 });
    const bytes = new Uint8Array(await file.arrayBuffer());
    // The browser's file type is only a claim: the first bytes must match it.
    if (!looksLike(bytes, file.type)) return NextResponse.json({ error: "bad_type" }, { status: 415 });
    if (file.type === "application/pdf" && !pdfAllowed(bytes, MAX_PDF_PAGES)) {
      // Refused either for its page count, or (over 1.5 MB) because the pages are compressed and can't be counted.
      return NextResponse.json({ error: pdfPageCount(bytes) > MAX_PDF_PAGES ? "too_many_pages" : "pdf_unchecked" }, { status: 413 });
    }
    fileInfo = file.type === "application/pdf" ? { kind: "pdf", pages: pdfPageCount(bytes) } : { kind: "image", pages: 0 };
    const data = Buffer.from(bytes).toString("base64");
    if (file.type === "application/pdf") {
      content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data } });
    } else if ((IMAGE_TYPES as readonly string[]).includes(file.type)) {
      content.push({ type: "image", source: { type: "base64", media_type: file.type as ImageType, data } });
    } else {
      return NextResponse.json({ error: "bad_type" }, { status: 415 });
    }
  }
  if (rawText) {
    if (rawText.length > LIMITS.translateMaxChars) return NextResponse.json({ error: "too_long" }, { status: 413 });
    // The pasted text is redacted, then checked for pasted instructions, code and the other hard blocks, before anything
    // is reserved or sent. A real administrative document has no service word requirement (lib/topic-gate.ts documentGate).
    const safeText = redact(rawText).text;
    const scope = isMock() ? ({ ok: true } as const) : documentGate(safeText);
    if (!scope.ok) {
      count("ask_blocked_offtopic");
      return NextResponse.json({ error: "out_of_scope" }, { status: 422 });
    }
    content.push({ type: "text", text: `<document>\n${untag(safeText)}\n</document>` });
  }
  if (content.length === 0) return NextResponse.json({ error: "empty" }, { status: 400 });
  const instruction = mode === "full" ? "Translate this document." : "Summarise this document and list what I need to do.";
  content.push({ type: "text", text: instruction });

  const headers = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" };
  if (isMock()) return new Response(streamText(mockTranslation(target, mode)), { headers });
  // Automated clients get nothing (BotID, like /api/ask). Checked before any slot, count, hold or model call, and a
  // failed check refuses too: it never spends.
  if (await isBotRequest()) return NextResponse.json({ error: "unverified" }, { status: 403 });
  // Out of provider credit (or a rejected key) a moment ago: say "paused" at once, before any slot or daily count is used.
  if (aiBlockedNow()) return NextResponse.json({ error: "paused" }, { status: 429 });
  // At most two translations running at once per visitor. Checked first: a request refused here must not use one
  // of the day's documents.
  const release = await acquireSlot("translate", clientIp(req.headers), Number(process.env.TRANSLATE_CONCURRENCY_PER_IP) || 2);
  if (!release) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  // Spending guard (lib/spend.ts): kill switch, daily budget, per-visitor daily quota.
  const allowed = await allowAi(clientIp(req.headers), "translate");
  if (!allowed.ok) {
    await release();
    return NextResponse.json({ error: allowed.reason === "quota" ? "quota" : "paused" }, { status: 429 });
  }

  const system = translateSystemPrompt(target, mode);

  // Plain text (no file), when AI_PRIMARY_STEPS includes "translate": try the low-cost model (lib/primary.ts) and
  // check the whole reply before sending it. Files and images always go to Claude; any error or failed check too.
  const primary = !hasFile ? primaryFor("translate") : null;
  if (primary && !primaryCoolingDown(primary.tier) && !req.signal.aborted) {
    registerPrice(primary.priceKey, primary.price);
    const userText = content.map((c) => (c.type === "text" ? c.text : "")).join("\n\n");
    let pTicket: Awaited<ReturnType<typeof reserveAiCall>>;
    try {
      pTicket = await reserveAiCall(primary.priceKey, textTokenBound(system, userText), LIMITS.translateMaxTokens);
    } catch (err) {
      await release();
      throw err;
    }
    if (!pTicket.ok) {
      await release();
      return NextResponse.json({ error: "paused" }, { status: 429 });
    }
    let pUsage: Usage | undefined;
    let outcome = "";
    try {
      const reply = await callPrimary(primary, system, userText, LIMITS.translateMaxTokens, { timeoutMs: Math.min(primary.timeoutMs, 15_000), signal: req.signal });
      pUsage = reply.usage;
      const check = reply.truncated ? { ok: false, reasons: ["truncated"] } : checkTranslation(redact(rawText).text, reply.text, target);
      if (check.ok) {
        count("translate");
        count("translate_primary");
        console.log(`[translate] ${JSON.stringify({ primary: "ok" })}`);
        await release();
        return new Response(streamText(reply.text, 0), { headers });
      }
      outcome = `check:${check.reasons.join("|")}`;
    } catch (err) {
      if (unbilledRejection(err, false)) pUsage = {};
      outcome = err instanceof PrimaryError ? `error:${err.kind}` : "error:other";
      console.warn(`[translate] first-choice model failed (${primary.provider} ${primary.model}):`, err instanceof Error ? err.message : err);
    } finally {
      await pTicket.finish(pUsage).catch(() => undefined);
    }
    count("translate_primary_fallback");
    console.log(`[translate] ${JSON.stringify({ primary: outcome })}`);
    if (req.signal.aborted) {
      await release();
      return new Response(null, { status: 499 });
    }
  }
  // Binary documents and images can expand during decoding. Reserve against Haiku/Sonnet's 1M-token context.
  // Reserve by what was sent (pages, image), not the model's whole context: ten PDFs used to hold the day's budget.
  const fileBound = fileInfo ? fileTokenBound(fileInfo.kind, fileInfo.pages, MAX_PDF_PAGES) : 0;
  const inputLimit = textTokenBound(system, rawText + instruction) + fileBound;
  let ticket: Awaited<ReturnType<typeof reserveAiCall>>;
  try {
    ticket = await reserveAiCall(MODELS.answer, inputLimit, LIMITS.translateMaxTokens);
  } catch (err) {
    await release();
    throw err;
  }
  if (!ticket.ok) {
    await release();
    return NextResponse.json({ error: "paused" }, { status: 429 });
  }

  const enc = new TextEncoder();
  const out = new ReadableStream<Uint8Array>({
    async start(controller) {
      let usage: Usage | undefined;
      let wrote = false;
      try {
        if (req.signal.aborted) {
          usage = {};
          return;
        }
        const stream = anthropic().messages.stream({
          model: MODELS.answer,
          max_tokens: LIMITS.translateMaxTokens,
          thinking: { type: "disabled" },
          system,
          messages: [{ role: "user", content }],
        }, { maxRetries: 0 });
        req.signal.addEventListener("abort", () => stream.abort());
        for await (const ev of stream) {
          if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
            controller.enqueue(enc.encode(ev.delta.text));
            wrote = true;
          }
        }
        const final = await stream.finalMessage().catch(() => null);
        usage = final?.usage;
        noteAiOk();
        count("translate");
        // Never pass off part of a document as all of it, or nothing at all as a result.
        if (!wrote || final?.stop_reason === "refusal") controller.enqueue(enc.encode("\n\n\u0000ERROR"));
        else if (final?.stop_reason === "max_tokens") controller.enqueue(enc.encode("\n\n\u0000TRUNCATED"));
      } catch (err) {
        console.error("[translate] failed:", err instanceof Error ? err.message : err);
        noteAiError(err);
        // Refused before any output (e.g. a file the provider can't read): not billed, so release the hold.
        if (unbilledRejection(err, wrote)) usage = {};
        controller.enqueue(enc.encode("\n\n\u0000ERROR"));
      } finally {
        try {
          await ticket.finish(usage);
        } finally {
          await release().catch(() => undefined);
          controller.close();
        }
      }
    },
  });
  return new Response(out, { headers });
}
