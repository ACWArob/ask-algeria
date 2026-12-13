/**
 * Runs in the browser before the page does. Vercel BotID adds its proof to every POST /api/ask and /api/translate (lib/botid.ts
 * checks it). Only in Vercel builds (next.config.mjs): elsewhere the challenge script doesn't exist and asking would fail.
 */
import { initBotId } from "botid/client/core";

if (process.env.BOTID_CLIENT) initBotId({ protect: [{ path: "/api/ask", method: "POST" }, { path: "/api/translate", method: "POST" }] });
