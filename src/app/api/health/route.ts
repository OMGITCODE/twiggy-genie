/** Health check: is the app up and can it reach the database? Reveals nothing sensitive. */
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { FALLBACK_MODELS, GENIE_MODEL } from "@/lib/genie/agent";

export async function GET() {
  const started = Date.now();
  try {
    const res = await getDb().execute(sql`select count(*)::int as n from restaurants`);
    const n = (res.rows[0] as { n: number }).n;
    return Response.json({
      status: "ok",
      database: "ok",
      catalogue_loaded: n === 120,
      db_ms: Date.now() - started,
      // Not secret; lets the eval report say exactly what it tested.
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
      genie_model: GENIE_MODEL,
      genie_fallback_models: FALLBACK_MODELS,
    });
  } catch {
    return Response.json({ status: "degraded", database: "unreachable" }, { status: 503 });
  }
}
