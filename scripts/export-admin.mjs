#!/usr/bin/env node
// Node 24+. Pass an output directory that does not exist yet. Uses the existing shared-store environment.
import { mkdir, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { resolve } from "node:path";

const root = new URL("../", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/server") return next("next/server.js", context);
    if (specifier.startsWith("@/")) return next(new URL(specifier.slice(2) + ".ts", root).href, context);
    return next(specifier, context);
  },
});

try {
  if (process.argv.length !== 3) throw new Error("Usage: node scripts/export-admin.mjs <new-output-directory>");
  const { adminTables, toCsv } = await import("../lib/admin-export.ts");
  const directory = resolve(process.argv[2]);
  const tables = await adminTables();
  await mkdir(directory, { mode: 0o700 });
  await Promise.all(Object.entries(tables).map(([name, rows]) =>
    writeFile(resolve(directory, name + ".csv"), toCsv(rows), { mode: 0o600, flag: "wx" })));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
