import { isRtl } from "@/lib/i18n/core";
import type { Locale } from "@/lib/i18n";

const number = String.raw`(?:\p{Sc}\s*|(?<!\p{L})[A-Za-z]-?)?\p{Nd}+(?:[.,٫٬]\p{Nd}+|[   ]\p{Nd}{3}(?!\p{Nd}))*(?:[A-Za-z]+|\s*[%٪\p{Sc}])?`;
// Phone-style runs ("+213 21 45 67 89", "0555 12 34 56"): three or more short groups stay in reading order.
const phone = String.raw`\+?\(?\p{Nd}{1,4}\)?(?:[   .-]\p{Nd}{2,4}){2,}`;
const run = new RegExp(`(${phone}|${number}(?:\\s*[/–−-]\\s*${number})*)`, "gu");

/**
 * Keep amounts, ranges, dates, phone numbers and form identifiers in reading order inside RTL prose.
 * `isolate-override` (not only `isolate`) is needed: Arabic-Indic digits are bidi class AN and an LTR
 * isolate alone still reverses the order of their space-separated groups.
 */
export function GuideNumbers({ text, locale }: { text: string; locale: Locale }) {
  if (!isRtl(locale)) return text;
  return text.split(run).map((part, i) =>
    i % 2 ? <bdi key={i} dir="ltr" className="whitespace-nowrap" style={{ unicodeBidi: "isolate-override" }}>{part}</bdi> : part,
  );
}
