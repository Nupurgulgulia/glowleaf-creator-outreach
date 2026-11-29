import { json, jsonError } from "@/lib/api/http";
import { getDb } from "@/lib/db/client";
import { getOutbox } from "@/lib/runs/queries";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/runs/{id}/outbox — every email sent (and, from step 4, received) for the run, oldest first. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const db = await getDb();
    const messages = await getOutbox(db, id);
    if (!messages) return jsonError(404, "RUN_NOT_FOUND", `No run with id ${id}.`);
    return json(200, { run_id: id, messages });
  } catch (e) {
    console.error("[GET /api/runs/:id/outbox]", e);
    return jsonError(503, "DATABASE_UNAVAILABLE", "The database could not be reached. Try again in a moment.");
  }
}
