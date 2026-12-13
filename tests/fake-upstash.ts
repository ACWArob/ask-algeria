import { vi } from "vitest";
import { Kv } from "@/lib/kv";

const URL_ = "https://eu1-test.upstash.io";

/** A fake Upstash REST /pipeline endpoint over a Map (enough Redis for these tests). Records every request. */
export function fakeUpstash() {
  const data = new Map<string, string>();
  const ttl = new Map<string, number>();
  const requests: { url: string; auth: string | null; body: string[][] }[] = [];
  const run = (c: string[]): unknown => {
    const [op, k, ...a] = c;
    switch (op) {
      case "GET":
        return data.get(k) ?? null;
      case "SET":
        data.set(k, a[0]);
        if (a[1] === "EX") ttl.set(k, Number(a[2]));
        if (a[1] === "PX") ttl.set(k, Number(a[2]) / 1000);
        return "OK";
      case "MGET":
        return [k, ...a].map((key) => data.get(key) ?? null);
      case "SMEMBERS":
        return [];
      case "PTTL":
        return data.has(k) ? (ttl.has(k) ? ttl.get(k)! * 1000 : -1) : -2;
      case "INCR":
        data.set(k, String(Number(data.get(k) ?? 0) + 1));
        return Number(data.get(k));
      case "INCRBY":
        data.set(k, String(Number(data.get(k) ?? 0) + Number(a[0])));
        return Number(data.get(k));
      case "INCRBYFLOAT":
        data.set(k, String(Number(data.get(k) ?? 0) + Number(a[0])));
        return data.get(k); // Upstash returns the float as a string
      case "EVAL": {
        // The metrics flush script (lib/metrics.ts): EVAL script numkeys key… ttl count…
        if (c[1].includes("-- metrics flush")) {
          const n = Number(a[0]);
          const keys = a.slice(1, 1 + n);
          const [ttlArg, ...counts] = a.slice(1 + n);
          keys.forEach((key, i) => {
            data.set(key, String(Number(data.get(key) ?? 0) + Number(counts[i])));
            ttl.set(key, Number(ttlArg));
          });
          return n;
        }
        // The quota script (lib/spend.ts QUOTA_ADMIT): spend key, then (hour, day) window keys; budget, limits, TTL.
        if (!c[1].includes("INCRBYFLOAT")) {
          const n = Number(a[0]) - 1;
          const keys = a.slice(2, 2 + n);
          const [budget, ...rest] = a.slice(2 + n);
          const limits = rest.slice(0, n).map(Number);
          const seconds = rest[n];
          if (Number(data.get(a[1]) ?? 0) >= Number(budget)) return 0;
          const used = (key: string) => Number(data.get(key) ?? 0);
          const order = [...keys.keys()].filter((i) => i % 2 === 1).concat([...keys.keys()].filter((i) => i % 2 === 0));
          for (const i of order) if (limits[i] > 0 && used(keys[i]) >= limits[i]) return i + 1;
          keys.forEach((key, i) => {
            if (limits[i] <= 0) return;
            data.set(key, String(used(key) + 1));
            ttl.set(key, Number(seconds));
          });
          return 0;
        }
        const [, settledKey, heldKey, fullKey, costArg, limitArg, secondsArg, actualArg] = a;
        const held = Number(data.get(heldKey) ?? 0);
        const settled = Number(data.get(settledKey) ?? 0);
        const cost = Number(costArg);
        if (actualArg === undefined) {
          if (Math.round((settled + held + cost) * 1e8) > Number(limitArg)) {
            data.set(fullKey, "1");
            return 0;
          }
          data.delete(fullKey);
          data.set(heldKey, String(held + cost));
          ttl.set(heldKey, Number(secondsArg));
          return 1;
        }
        data.set(settledKey, String(settled + Number(actualArg)));
        data.set(heldKey, String(held - cost));
        ttl.set(settledKey, Number(secondsArg));
        if (Math.round((settled + Number(actualArg) + held) * 1e8) <= Number(limitArg)) data.delete(fullKey);
        return data.get(settledKey);
      }
      case "EXPIRE":
        ttl.set(k, Number(a[0]));
        return 1;
      default:
        throw new Error(`unsupported ${op}`);
    }
  };
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as string[][];
    requests.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), body });
    return new Response(JSON.stringify(body.map((c) => ({ result: run(c) }))), { status: 200 });
  });
  const kv = new Kv({ url: `${URL_}/`, token: "tok", fetch: fetch as unknown as typeof globalThis.fetch });
  const commands = () => requests.reduce((n, r) => n + r.body.length, 0);
  return { data, ttl, requests, fetch, kv, commands };
}
