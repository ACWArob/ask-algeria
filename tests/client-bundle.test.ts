import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");

/** Files and packages a module pulls into the bundle at load time: not `import type`, not lazy import(). */
function staticImports(file: string): string[] {
  return [...read(file).matchAll(/^(?:import|export)\s+(?!type\s)(?:[^;'"]*?\sfrom\s+)?["']([^"']+)["']/gm)].map((m) => m[1]);
}

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? path.join(path.dirname(from), spec) : null;
  if (base === null) return null;
  return ["", ".ts", ".tsx", ".mjs", "/index.ts"].map((e) => base + e).find((f) => /\.\w+$/.test(f) && existsSync(path.join(ROOT, f))) ?? null;
}

/** Everything reachable from `entry`: our files plus package names. */
function bundleOf(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (file.endsWith(".json") || !existsSync(path.join(ROOT, file))) continue;
    for (const spec of staticImports(file)) {
      const next = resolve(file, spec);
      if (next) queue.push(next);
      else seen.add(spec);
    }
  }
  return seen;
}

const clients = readdirSync(path.join(ROOT, "components"))
  .map((f) => `components/${f}`)
  .filter((f) => read(f).startsWith('"use client"'));

describe("what the browser downloads", () => {
  it("no client component ships all four language files (pages pass the one dictionary they need)", () => {
    expect(clients.length).toBeGreaterThan(5);
    for (const c of clients) expect([...bundleOf(c)].filter((f) => /^lib\/i18n\/(index\.ts|\w\w\.json)$/.test(f)), c).toEqual([]);
  });

  it("the home page loads the Markdown renderer only when a written answer needs it", () => {
    expect([...bundleOf("components/HomeClient.tsx")]).not.toContain("react-markdown");
  });
});
