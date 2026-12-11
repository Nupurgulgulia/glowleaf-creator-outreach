import { json, jsonError } from "@/lib/api/http";
import { background } from "@/lib/api/background";
import { getDb } from "@/lib/db/client";
import { getDashboard } from "@/lib/runs/dashboard";
import { tickDue } from "@/lib/runs/tick";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** GET /api/dashboard: runs, one row per invitation (with the rule and reason that closed it) and email counts. */
export async function GET() {
  try {
    const db = await getDb();
    await background(() => tickDue(db, new Date(), 3), "[GET /api/dashboard] opportunistic tick");
    return json(200, await getDashboard(db));
  } catch (e) {
    console.error("[GET /api/dashboard]", e);
    return jsonError(503, "DATABASE_UNAVAILABLE", "The database could not be reached. Try again in a moment.");
  }
}
