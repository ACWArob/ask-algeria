/**
 * Vercel BotID, Basic level (free on every plan): is this request from an automated client? The browser attaches the
 * proof (instrumentation-client.ts). Only on Vercel, where it can be checked; BOTID=off turns it off (redeploy).
 * Verified bots count as bots. A check that fails refuses too, like the spending guard when its store is down.
 */
import { checkBotId } from "botid/server";

export async function isBotRequest(env: Record<string, string | undefined> = process.env): Promise<boolean> {
  if (!env.VERCEL || env.BOTID === "off") return false;
  try {
    const verdict = await checkBotId();
    // Only an explicit "not a bot" passes: when its service returns an error, botid leaves isBot undefined.
    return verdict.isBot !== false || verdict.isVerifiedBot === true;
  } catch (err) {
    console.error(`[botid] check failed, no written answer: ${err instanceof Error ? err.message : err}`);
    return true;
  }
}
