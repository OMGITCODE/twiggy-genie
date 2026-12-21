/** Health check: is the app up and can it reach the database? Reveals nothing sensitive. */
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";


export async function GET() {
  const started = Date.now();
  try {
    const res = await getDb().execute(sql`select count(*)::int as n from restaurants`);
    const n = (res.rows[0] as { n: number }).n;
    return Response.json({ status: "ok", database: "ok", catalogue_loaded: n === 120, db_ms: Date.now() - started });
  } catch {
    return Response.json({ status: "degraded", database: "unreachable" }, { status: 503 });
  }
}
