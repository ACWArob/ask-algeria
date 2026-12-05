/** ?lang= helpers with no imports, so the browser can use them without pulling in dictionaries. */

/** Request header proxy.ts sets from ?lang= so server components can read it. */
export const LANG_HEADER = "x-ask-lang";

/** The same address without ?lang= (path, query and hash), or null when there is nothing to remove. */
export function withoutLangParam(href: string): string | null {
  const url = new URL(href);
  if (!url.searchParams.has("lang")) return null;
  url.searchParams.delete("lang");
  return `${url.pathname}${url.search}${url.hash}`;
}
