/**
 * The "Which consulate covers me?" box on /embassies. Runs in the browser: no data imports here, the server
 * builds the index (lib/missions officeIndex) and passes it down.
 */
import { foldText } from "@/lib/fold";
import { detectMultiPostCountry, detectPost } from "@/lib/posts";

export interface Office { id: string; post: string; country: string }
export interface OfficeIndex {
  /** Website host (or <id>.mfa.gov.dz) → office. */
  hosts: Record<string, Office>;
  /** placeKey(city name in en / fr / ar) → the office in that city. */
  cities: Record<string, Office>;
  /** placeKey(country name) → its office, or null when it has offices in several cities. */
  countries: Record<string, Office | null>;
}
export type Found = ({ kind: "office" } & Office) | { kind: "algeria" | "city" | "unknown" };

export const placeKey = (s: string) => foldText(s.trim()).replace(/^ال(?=\S{3,})/, "");

/** The longest indexed name written as whole words inside the text ("I live in Frankfurt", "ساكن في القاهرة"). */
function named<T>(key: string, table: Record<string, T>): T | undefined {
  const hit = Object.keys(table)
    .filter((n) => new RegExp(`(?<![\\p{L}\\p{N}])(?:[وفب]?ال)?${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(key))
    .sort((a, b) => b.length - a.length)[0];
  return hit === undefined ? undefined : table[hit];
}

export function findOffice(text: string, index: OfficeIndex): Found {
  const hit = detectPost(text);
  if (hit?.inAlgeria) return { kind: "algeria" };
  const office = (o: Office | null): Found => (o ? { kind: "office", ...o } : { kind: "city" });

  const key = placeKey(text);
  if (Object.hasOwn(index.cities, key)) return office(index.cities[key]);
  if (Object.hasOwn(index.countries, key)) return office(index.countries[key]);

  // A city with its own office beats the region tables' main office in the same country ("I live in Frankfurt"),
  // but not one in another country ("Kingston, Ontario" is in Canada).
  const regional = hit?.domains.map((d) => index.hosts[d.replace(/^www\./, "")]).find(Boolean);
  const city = named(key, index.cities);
  if (city && (!regional || regional.country === city.country)) return office(city);
  if (hit) return regional ? office(regional) : { kind: "unknown" };

  if (detectMultiPostCountry(text)) return { kind: "city" };
  const country = named(key, index.countries);
  return country === undefined ? { kind: "unknown" } : office(country);
}
