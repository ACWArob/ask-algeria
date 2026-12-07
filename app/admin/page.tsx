import type { Metadata } from "next";
import { cookies } from "next/headers";
import { ADMIN_COOKIE, verifyAdminCookie } from "@/lib/admin";
import { dailyMetrics, type Metric } from "@/lib/metrics";
import { budgetUsd, spentToday } from "@/lib/spend";

export const dynamic = "force-dynamic";

// Titles come from generateMetadata (a body <title> loses to the layout's). Never indexed, whatever PUBLIC_SITE says.
export async function generateMetadata(): Promise<Metadata> {
  return { title: "Admin", robots: { index: false, follow: false } };
}

const ERRORS: Record<string, string> = {
  error: "That token isn't right.",
  tooMany: "Too many attempts. Wait ten minutes.",
  notConfigured: "ADMIN_TOKEN isn't set (16+ characters) on this deployment.",
};

const ROWS: [Metric, string][] = [
  ["ask", "Questions (all)"],
  ["ask_admin", "…of which admin (limit skipped)"],
  ["ask_cached", "Answered from cache (free)"],
  ["ask_answered", "Written by the model"],
  ["ask_failed", "Failed"],
  ["ask_blocked_quota", "Blocked: per-visitor limit"],
  ["ask_blocked_budget", "Blocked: daily budget"],
  ["ask_blocked_disabled", "Blocked: AI off"],
  ["ask_blocked_ai_unavailable", "Blocked: AI unavailable"],
  ["ask_blocked_offtopic", "Blocked: off-topic"],
];

export default async function AdminPage(props: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await props.searchParams;
  const isAdmin = await verifyAdminCookie(process.env, (await cookies()).get(ADMIN_COOKIE)?.value);

  if (!isAdmin) {
    const err = error && Object.hasOwn(ERRORS, error) ? ERRORS[error] : null;
    return (
      <main id="main" className="mx-auto max-w-sm px-4 pt-16">
        <h1 className="display text-2xl font-bold">Admin</h1>
        <form action="/api/admin/login" method="post" className="mt-6 space-y-4">
          <label htmlFor="token" className="block font-semibold">Admin token</label>
          <input id="token" name="token" type="password" required autoComplete="off" autoFocus className="field" />
          {err && <p role="alert" className="text-sm font-semibold text-alert">{err}</p>}
          <button type="submit" className="btn-primary w-full">Sign in</button>
        </form>
      </main>
    );
  }

  const counts = (await dailyMetrics(1).catch(() => []))[0]?.counts ?? {};
  const spent = spentToday();
  const cap = budgetUsd();
  return (
    <main id="main" className="mx-auto max-w-lg px-4 pt-16">
      <h1 className="display text-2xl font-bold">Admin</h1>
      <p className="mt-2 text-muted">
        Tester mode is on for this browser: the per-visitor limit ({process.env.AI_DAILY_PER_IP || 40}/day) is skipped.
        The daily budget and the AI kill switch still apply.
      </p>
      <h2 className="mt-8 font-semibold">Today (UTC)</h2>
      <table className="mt-2 w-full text-start">
        <tbody>
          {ROWS.map(([m, label]) => (
            <tr key={m} className="border-b border-line">
              <td className="py-1.5">{label}</td>
              <td className="py-1.5 text-end tabular-nums">{counts[m] ?? 0}</td>
            </tr>
          ))}
          <tr>
            <td className="py-1.5 font-semibold">Spend vs daily cap</td>
            <td className="py-1.5 text-end tabular-nums">${spent.toFixed(3)} / ${cap.toFixed(2)}</td>
          </tr>
        </tbody>
      </table>
      <form action="/api/admin/logout" method="post" className="mt-8">
        <button type="submit" className="btn-quiet">Sign out</button>
      </form>
    </main>
  );
}
