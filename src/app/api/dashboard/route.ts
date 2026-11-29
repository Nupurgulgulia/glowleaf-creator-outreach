import { json, jsonError } from "@/lib/api/http";
import { getDb } from "@/lib/db/client";
import { getDashboard } from "@/lib/runs/dashboard";
import { tickDue } from "@/lib/runs/tick";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/** GET /api/dashboard: runs, one row per invitation (with the rule and reason that closed it) and email counts. */
export async function GET() {
  try {
    const db = await getDb();
    await tickDue(db, new Date(), 3).catch((e) => console.error("[GET /api/dashboard] opportunistic tick", e));
    return json(200, await getDashboard(db));
  } catch (e) {
    console.error("[GET /api/dashboard]", e);
    return jsonError(503, "DATABASE_UNAVAILABLE", "The database could not be reached. Try again in a moment.");
  }
}
