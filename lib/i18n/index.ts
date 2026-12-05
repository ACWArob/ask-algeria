import en from "./en.json";
import fr from "./fr.json";
import ar from "./ar.json";
import dz from "./dz.json";
import type { Locale } from "./core";

export * from "./core";

export type Dict = typeof en;

const DICTS: Record<Locale, Dict> = { en, fr, ar, dz };

export function getDict(locale: Locale): Dict {
  return DICTS[locale];
}
