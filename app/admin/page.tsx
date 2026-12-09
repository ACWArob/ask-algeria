import type { Metadata } from "next";
import { cookies } from "next/headers";
import { ADMIN_COOKIE, verifyAdminCookie } from "@/lib/admin";
import { dailyMetrics, type Metric } from "@/lib/metrics";
import { listReports, STATUSES, type Report, type ReportStatus } from "@/lib/reports";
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
  store: "The report store didn't answer. Reload in a minute.",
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

export default async function AdminPage(props: { searchParams: Promise<{ error?: string; status?: string }> }) {
  const { error, status } = await props.searchParams;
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
  const show = STATUSES.includes(status as ReportStatus) ? (status as ReportStatus) : status === "all" ? undefined : "open";
  const listed = await listReports(show).catch(() => null);
  const reports = listed?.slice(0, 100) ?? [];
  return (
    <main id="main" className="mx-auto max-w-2xl px-4 pb-16 pt-16">
      <h1 className="display text-2xl font-bold">Admin</h1>
      <p className="mt-2 text-muted">
        Tester mode is on for this browser: the per-IP limits ({process.env.AI_HOURLY_PER_IP || 15}/hour,{" "}
        {process.env.AI_DAILY_PER_IP || 60}/day) are skipped.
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
      <h2 className="mt-10 font-semibold">&ldquo;Is this wrong?&rdquo; reports</h2>
      {error === "store" && listed && <p role="alert" className="mt-2 font-semibold text-alert">{ERRORS.store}</p>}
      <nav className="mt-2 flex gap-3 text-sm" aria-label="Report status">
        {[...STATUSES, "all"].map((st) => (
          <a key={st} href={`/admin?status=${st}`} aria-current={(show ?? "all") === st ? "page" : undefined} className={(show ?? "all") === st ? "font-semibold underline" : "text-muted underline"}>
            {st}
          </a>
        ))}
      </nav>
      {!listed && <p role="alert" className="mt-3 font-semibold text-alert">{ERRORS.store}</p>}
      {listed && reports.length === 0 && <p className="mt-3 text-muted">None.</p>}
      <ul className="mt-3 space-y-4">
        {reports.map((r) => <ReportCard key={r.id} r={r} />)}
      </ul>
      <form action="/api/admin/logout" method="post" className="mt-8">
        <button type="submit" className="btn-quiet">Sign out</button>
      </form>
    </main>
  );
}

/** One report. Every field is visitor text: React prints it escaped, and the link is only clickable as a plain https URL. */
function ReportCard({ r }: { r: Report }) {
  return (
    <li className="rounded-2xl border border-line p-3 text-sm">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold">{r.status}</span>
        <span>{r.reason}</span>
        <span className="text-muted">{r.at.slice(0, 16).replace("T", " ")} · {r.lang ?? "?"} · {r.place ?? "no place"} · {r.version}</span>
        <span className="text-muted" dir="ltr">{r.id}{r.member ? " · disputed answer" : ""}</span>
      </p>
      <p dir="auto" className="mt-2 whitespace-pre-wrap font-semibold">{r.question}</p>
      {r.text && <p dir="auto" className="mt-1 whitespace-pre-wrap">{r.text}</p>}
      {r.link && (
        <p className="mt-1 break-all" dir="ltr">
          Suggested source: <a href={r.link} rel="noopener noreferrer nofollow" target="_blank" className="underline">{r.link}</a>
        </p>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer text-muted">Answer and sources ({r.sources.length})</summary>
        <p dir="auto" className="mt-1 whitespace-pre-wrap">{r.answer}</p>
        <ol className="mt-2 list-decimal ps-5" dir="ltr">
          {r.sources.map((s) => <li key={s.url} className="break-all">{s.title} {s.url}</li>)}
        </ol>
      </details>
      {r.note && <p className="mt-2 text-muted">Note: {r.note}</p>}
      <form action="/api/admin/reports" method="post" className="mt-3 flex flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={r.id} />
        <input name="note" maxLength={500} placeholder="Note (what was fixed, or why rejected)" aria-label="Note" className="field min-w-0 flex-1 text-sm" />
        {STATUSES.filter((st) => st !== r.status).map((st) => (
          <button key={st} type="submit" name="status" value={st} className="btn-quiet">{st === "open" ? "Reopen" : st === "fixed" ? "Mark fixed" : "Reject"}</button>
        ))}
      </form>
    </li>
  );
}
