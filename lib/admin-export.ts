import { dailyMetrics } from "@/lib/metrics";
import { listReports, REASONS } from "@/lib/reports";
import { sheetSafe } from "@/lib/redact";
import questions from "../data/warm-questions.json" with { type: "json" };

type Cell = string | number;

export function ratingsRows(reports: Awaited<ReturnType<typeof listReports>>): Cell[][] {
  return reports.flatMap(({ at, lang, question, reason }) => {
    const day = typeof at === "string" ? at.slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
    // Only reviewed public wording can pass through. Pattern redaction alone cannot identify names or addresses.
    const approved = questions.find((item) => item.lang === lang && item.q === question);
    return [[day, ["en", "fr", "ar", "dz"].find((item) => item === lang) ?? "", "down",
      REASONS.find((item) => item === reason) ?? "", approved?.q ?? ""]];
  });
}

export async function adminTables() {
  const [reports, daily] = await Promise.all([listReports(), dailyMetrics(31, Date.now(), true)]);
  return {
    ratings: [["date_utc", "language", "rating", "reason", "question"], ...ratingsRows(reports)],
    "daily-metrics": [["date_utc", "metric", "count"], ...daily.flatMap(({ day, counts }) =>
      Object.entries(counts).map(([metric, count]) => [day, metric, count]))],
    "top-questions": [["question", "language", "search_count", "availability"],
      ["", "", "", "Search question and topic rankings are not collected"]],
  };
}

export function toCsv(rows: Cell[][]): string {
  return "\uFEFF" + rows.map((row) => row.map((cell) => {
    const value = typeof cell === "string" ? String(sheetSafe(cell.trim())) : String(cell);
    return `"${value.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n") + "\r\n";
}
