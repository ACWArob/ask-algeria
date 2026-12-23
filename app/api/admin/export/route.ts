import { ADMIN_COOKIE, adminEnabled, adminFromRequest } from "@/lib/admin";
import { adminTables, toCsv } from "@/lib/admin-export";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

export async function GET(req: Request) {
  if (!adminEnabled()) return new Response(null, { status: 404, headers });
  const session = await adminFromRequest(req);
  if (!session) {
    const supplied = (req.headers.get("cookie") ?? "").split(";").some((part) => part.trimStart().startsWith(`${ADMIN_COOKIE}=`));
    return new Response(null, { status: supplied ? 401 : 404, headers });
  }
  const table = new URL(req.url).searchParams.get("table") ?? "ratings";
  if (table !== "ratings" && table !== "daily-metrics" && table !== "top-questions") {
    return new Response(null, { status: 400, headers });
  }
  try {
    const tables = await adminTables();
    return new Response(toCsv(tables[table]), {
      headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${table}.csv"` },
    });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
