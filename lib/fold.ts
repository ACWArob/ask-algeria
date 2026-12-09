/** Lowercase, no Latin accents, unified Arabic letter variants: for search in any language. Browser-safe. */
export function foldText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
}

/** No punctuation or hyphens: "Washington DC" finds "Washington, D.C.", "Saint Etienne" finds "Saint-Étienne". */
const searchKey = (s: string) => foldText(s).replace(/[.,'’]/g, "").replace(/[-\s]+/g, " ").trim();

/** Does the text of a list row contain what was typed in its search box? */
export function searchMatches(text: string, query: string): boolean {
  const q = searchKey(query).replace(/^ال(?=\S{3,})/, "");
  return !q || searchKey(text).includes(q);
}
