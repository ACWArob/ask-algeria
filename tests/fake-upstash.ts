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
        return "OK";
      case "INCR":
        data.set(k, String(Number(data.get(k) ?? 0) + 1));
        return Number(data.get(k));
      case "INCRBYFLOAT":
        data.set(k, String(Number(data.get(k) ?? 0) + Number(a[0])));
        return data.get(k); // Upstash returns the float as a string
      case "EVAL": {
        // The per-IP quota script (lib/spend.ts QUOTA_ADMIT): spend key, hour key, day key.
        if (a[0] === "3") {
          const [, spendK, hourK, dayK, budget, hourly, daily, seconds] = a;
          if (Number(data.get(spendK) ?? 0) >= Number(budget)) return 0;
          const used = (key: string) => Number(data.get(key) ?? 0);
          if (Number(daily) > 0 && used(dayK) >= Number(daily)) return 2;
          if (Number(hourly) > 0 && used(hourK) >= Number(hourly)) return 1;
          for (const [key, limit] of [[hourK, hourly], [dayK, daily]]) {
            if (Number(limit) <= 0) continue;
            data.set(key, String(used(key) + 1));
            ttl.set(key, Number(seconds));
          }
          return 0;
        }
        const [, settledKey, heldKey, costArg, limitArg, secondsArg, actualArg] = a;
        const held = Number(data.get(heldKey) ?? 0);
        const settled = Number(data.get(settledKey) ?? 0);
        const cost = Number(costArg);
        if (actualArg === undefined) {
          if (Math.round((settled + held + cost) * 1e8) > Number(limitArg)) return 0;
          data.set(heldKey, String(held + cost));
          ttl.set(heldKey, Number(secondsArg));
          return 1;
        }
        data.set(settledKey, String(settled + Number(actualArg)));
        data.set(heldKey, String(held - cost));
        ttl.set(settledKey, Number(secondsArg));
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
