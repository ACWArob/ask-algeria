import "server-only";
import { corpusById } from "@/lib/corpus";
import { sourceMeta } from "@/lib/source-meta";

/** Official pages that are gone (checked 2026-12-09): casnos.com.dz no longer resolves, the CNRC tariff page is a 404. */
const DEAD = /^https?:\/\/(?:www\.)?casnos\.com\.dz\/|^https:\/\/sidjilcom\.cnrc\.dz\/fr\/tarifs$/;

/** The link to give a visitor: our saved copy's archive link when the original is gone. */
export function liveUrl(url: string): string {
  if (!DEAD.test(url)) return url;
  const id = [...corpusById().values()].find((r) => r.url === url)?.id;
  return (id && sourceMeta(id)?.archivedUrl) || url;
}

/** Corpus records by every link we may show for them (no trailing slash): the original and its replacement. */
export function recordsByLink() {
  const norm = (u: string) => u.replace(/\/$/, "");
  return new Map([...corpusById().values()].flatMap((r) => [[norm(r.url), r] as const, [norm(liveUrl(r.url)), r] as const]));
}
