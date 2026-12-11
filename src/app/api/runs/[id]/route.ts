import { json, jsonError } from "@/lib/api/http";
import { getDb } from "@/lib/db/client";
import { advanceRun } from "@/lib/runs/advance";
import { getRunView } from "@/lib/runs/queries";
import { maybePollInbox } from "@/lib/inbound/throttle";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** GET /api/runs/{id} — run state, counts per outcome, every invitation and its timeline. Also nudges timers. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const db = await getDb();
    await maybePollInbox(db).catch(() => undefined);
    await advanceRun(db, id);
    const view = await getRunView(db, id);
    if (!view) return jsonError(404, "RUN_NOT_FOUND", `No run with id ${id}.`);
    return json(200, view);
  } catch (e) {
    console.error("[GET /api/runs/:id]", e);
    return jsonError(503, "DATABASE_UNAVAILABLE", "The database could not be reached. Try again in a moment.");
  }
}
