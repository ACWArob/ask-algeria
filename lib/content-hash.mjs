// What cached answers are written from: the official pages and the consulate records.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

export function contentHash(dataDir) {
  // File names are written out so the build can trace these two files and nothing else.
  const pages = readFileSync(path.join(dataDir, "corpus.json"));
  const missions = readFileSync(path.join(dataDir, "missions.json"));
  return createHash("sha256").update(pages).update(missions).digest("hex").slice(0, 16);
}
