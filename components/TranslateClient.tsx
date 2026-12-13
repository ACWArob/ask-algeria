"use client";

import { useEffect, useRef, useState } from "react";
import { fmt, LOCALES } from "@/lib/i18n/core";
import type { Dict, Locale } from "@/lib/i18n";
import { LIMITS } from "@/lib/config";
import { redact } from "@/lib/redact";
import { Markdown } from "./Markdown";
import { ERROR_MARK, readStream, TRUNCATED_MARK } from "./stream";

const ACCEPT = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif"];

type Status = "idle" | "working" | "done" | "error";

export function TranslateClient({ dict, locale }: { dict: Dict; locale: Locale }) {
  const t = dict.translate;
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [target, setTarget] = useState<Locale>(locale);
  const [mode, setMode] = useState<"summary" | "full">("summary");
  const [status, setStatus] = useState<Status>("idle");
  const [result, setResult] = useState("");
  const [truncated, setTruncated] = useState(false);
  /** The language the shown result was asked in; the "Translate into" box may have changed since. */
  const [outLang, setOutLang] = useState<Locale>(locale);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const pickId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const resultRef = useRef<HTMLElement>(null);
  const hasResult = result !== "";

  // On a phone the result sits under the whole form: bring it into view when its first words arrive.
  useEffect(() => {
    const el = resultRef.current;
    if (!hasResult || !el) return;
    const top = el.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight / 2) el.scrollIntoView({ block: "start" });
  }, [hasResult]);

  async function pickFile(f0: File | null) {
    setError(null);
    const pick = ++pickId.current;
    // A new choice replaces the old one even when it is refused: never send a file the person has moved on from.
    setFile(null);
    setPreparing(false);
    if (!f0) return;
    // Phone photos are often 4–10 MB: shrink to a sharp 2000 px JPEG so they fit the upload limit.
    // Other photo formats (HEIC, BMP) are converted too, where the browser can read them.
    const shrink = f0.type.startsWith("image/") && (f0.size > 1_500_000 || !ACCEPT.includes(f0.type));
    if (shrink) setPreparing(true);
    const f = shrink ? await shrinkImage(f0) : f0;
    if (pick !== pickId.current) return; // a newer file was chosen while this one was shrinking
    setPreparing(false);
    if (!ACCEPT.includes(f.type)) {
      setError(t.badType);
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    if (f.size > LIMITS.uploadMaxBytes) {
      setError(t.tooLarge);
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setFile(f);
  }

  async function submit() {
    setError(null);
    if (!text.trim() && !file) return setError(t.needInput);
    const red = redact(text);
    // The server counts the trimmed text after redaction; say so before uploading anything.
    if (red.text.trim().length > LIMITS.translateMaxChars) return setError(t.tooLong);
    setNotice(red.removed > 0 ? fmt(t.redacted, { n: red.removed }) : null);
    if (red.removed > 0) setText(red.text);

    const fd = new FormData();
    if (red.text.trim()) fd.set("text", red.text);
    if (file) fd.set("file", file);
    fd.set("target", target);
    fd.set("mode", mode);

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setStatus("working");
    setResult("");
    setTruncated(false);
    setOutLang(target);
    try {
      const res = await fetch("/api/translate", { method: "POST", body: fd, signal: ac.signal });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (!res.ok) {
        const code = ((await res.json().catch(() => ({}))) as { error?: string }).error;
        setError(
          code === "too_large" || (res.status === 413 && !code) ? t.tooLarge
          : code === "too_many_pages" ? t.tooManyPages
          : code === "pdf_unchecked" ? t.pdfUnchecked
          : code === "too_long" ? t.tooLong
          : code === "bad_type" ? t.badType
          : code === "rate_limited" ? dict.ask.rateLimited
          : code === "quota" ? t.quota
          : code === "paused" ? t.paused
          : code === "out_of_scope" ? t.outOfScope
          : code === "unverified" ? t.unverified
          : t.error,
        );
        setStatus("error");
        return;
      }
      const clean = (all: string) => all.replace(ERROR_MARK, "").replace(TRUNCATED_MARK, "").trim();
      const full = await readStream(res, (all) => setResult(clean(all)), ac.signal);
      if (full.includes(ERROR_MARK) || !clean(full)) {
        setError(t.error);
        setStatus("error");
      } else {
        setTruncated(full.includes(TRUNCATED_MARK));
        setStatus("done");
      }
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setError(t.error);
      setStatus("error");
    }
  }

  const busy = status === "working";
  const outDir = outLang === "ar" || outLang === "dz" ? "rtl" : "ltr";

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div>
          <label htmlFor="doc-text" className="mb-1.5 block font-semibold">{t.pasteLabel}</label>
          <textarea
            id="doc-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            dir="auto"
            placeholder={t.placeholder}
            className="field resize-y"
          />
        </div>

        <div className="flex items-center gap-3 text-sm text-muted" aria-hidden="true">
          <span className="h-px flex-1 bg-line" />
          {t.or}
          <span className="h-px flex-1 bg-line" />
        </div>

        <div>
          <label htmlFor="doc-file" className="mb-1.5 block font-semibold">{t.upload}</label>
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-dashed border-line bg-surface p-4">
            <input
              ref={fileRef}
              id="doc-file"
              type="file"
              accept={ACCEPT.join(",")}
              onChange={(e) => void pickFile(e.target.files?.[0] ?? null)}
              aria-describedby="file-hint"
              className="w-full text-sm file:me-3 file:min-h-[40px] file:cursor-pointer file:rounded-full file:border-0 file:bg-brand file:px-4 file:font-semibold file:text-brand-ink"
            />
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                void pickFile(e.target.files?.[0] ?? null);
                // Reset both inputs, so neither shows an older name and the same photo can be chosen again.
                e.target.value = "";
                if (fileRef.current) fileRef.current.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              className="min-h-[40px] rounded-full border border-brand/50 bg-paper px-4 font-semibold text-brand hover:bg-brand-soft"
            >
              {t.takePhoto}
            </button>
            <p id="file-hint" className="text-sm text-muted">{t.uploadHint}</p>
            {file && (
              <p className="flex w-full min-w-0 flex-wrap items-center gap-x-3">
                <bdi className="min-w-0 break-all text-sm font-semibold">{file.name}</bdi>
                <button
                  type="button"
                  className="link min-h-[40px] text-sm"
                  onClick={() => {
                    setFile(null);
                    if (fileRef.current) fileRef.current.value = "";
                  }}
                >
                  {t.remove}
                </button>
              </p>
            )}
          </div>
        </div>

        <div className="grid gap-6 sm:grid-cols-2">
          <div>
            <label htmlFor="target" className="mb-1.5 block font-semibold">{t.target}</label>
            <select id="target" value={target} onChange={(e) => setTarget(e.target.value as Locale)} className="field">
              {LOCALES.map((l) => (
                <option key={l} value={l}>{dict.lang[l]}</option>
              ))}
            </select>
          </div>
          <fieldset>
            <legend className="mb-1.5 font-semibold">{t.mode}</legend>
            <div className="space-y-2">
              {(["summary", "full"] as const).map((m) => (
                <label key={m} className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-surface px-3 py-2.5 has-[:checked]:border-brand has-[:checked]:bg-brand/5">
                  <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="mt-1.5 accent-[rgb(var(--brand))]" />
                  <span>{m === "full" ? t.modeFull : t.modeSummary}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <p className="flex gap-2 text-sm text-muted">
          <LockIcon />
          {t.privacy}
        </p>
        {notice && <p role="status" className="rounded-xl bg-brand-soft px-3 py-2 text-sm font-semibold text-brand">{notice}</p>}
        {error && <p role="alert" className="text-sm font-semibold text-alert">{error}</p>}
        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={busy || preparing}>
          {busy || preparing ? t.working : t.submit}
        </button>
      </form>

      <section ref={resultRef} aria-labelledby="result-h" aria-live="polite" aria-busy={busy} className="min-w-0 scroll-mt-20">
        <h2 id="result-h" className="display text-2xl font-semibold">{t.result}</h2>
        <div className="mt-4 min-h-[12rem] rounded-3xl border border-line bg-surface p-5 sm:p-7">
          {status === "idle" && <p className="text-muted">{t.sub}</p>}
          {busy && !result && <p className="animate-pulse text-muted">{t.working}</p>}
          {result && (
            <div dir={outDir} lang={outLang === "dz" ? "arq" : outLang} className={busy ? "caret" : ""}>
              <Markdown text={result} document />
            </div>
          )}
          {/* A reply that broke off: say so under the part shown, as the form's message is now off screen on a phone. */}
          {status === "error" && result && <p className="mt-6 text-sm font-semibold text-alert">{t.error}</p>}
          {status === "done" && truncated && <p role="alert" className="mt-6 text-sm font-semibold text-alert">{t.truncated}</p>}
          {status === "done" && <p className="mt-6 border-s-4 border-brand ps-3 text-sm font-semibold">{t.disclaimer}</p>}
        </div>
      </section>
    </div>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="4" y="9" width="12" height="8" rx="2" />
      <path d="M7 9V6.5a3 3 0 0 1 6 0V9" />
    </svg>
  );
}

/** Downscale a photo in the browser (longest side 2000 px, JPEG 0.85). Falls back to the original on failure. */
async function shrinkImage(f: File): Promise<File> {
  try {
    let src: ImageBitmap | HTMLImageElement;
    let w: number;
    let h: number;
    let release = () => {};
    if (typeof createImageBitmap === "function") {
      const bmp = await createImageBitmap(f);
      src = bmp;
      w = bmp.width;
      h = bmp.height;
      release = () => bmp.close();
    } else {
      // Older iOS: decode through an <img>.
      const url = URL.createObjectURL(f);
      const img = new Image();
      await new Promise<void>((ok, bad) => {
        img.onload = () => ok();
        img.onerror = () => bad(new Error("decode"));
        img.src = url;
      });
      src = img;
      w = img.naturalWidth;
      h = img.naturalHeight;
      release = () => URL.revokeObjectURL(url);
    }
    const scale = Math.min(1, 2000 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const g = canvas.getContext("2d");
    if (g) {
      // JPEG has no transparency: without a white sheet, black text on a transparent screenshot turns invisible.
      g.fillStyle = "#fff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(src, 0, 0, canvas.width, canvas.height);
    }
    release();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    canvas.width = canvas.height = 0;
    return blob ? new File([blob], f.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : f;
  } catch {
    return f;
  }
}
