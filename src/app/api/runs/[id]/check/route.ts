import { json, jsonError } from "@/lib/api/http";
import { getDb } from "@/lib/db/client";
import { advanceRun } from "@/lib/runs/advance";
import { getOutbox, getRunView } from "@/lib/runs/queries";
import { checkInvariants, INVARIANTS, type MessageJson, type RunJson } from "@/lib/testing/invariants";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/runs/{id}/check: runs the invariant checker over the run and its outbox, the same checker the test suite
 * and the live golden run use. `ok: true` means every promise in the brief held for this run.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const db = await getDb();
    await advanceRun(db, id).catch(() => undefined);
    const run = await getRunView(db, id);
    if (!run) return jsonError(404, "RUN_NOT_FOUND", `No run with id ${id}.`);
    const outbox = (await getOutbox(db, id)) ?? [];
    const violations = checkInvariants(run as unknown as RunJson, outbox as unknown as MessageJson[]);
    return json(200, { run_id: id, status: run.status, ok: violations.length === 0, violations, checked: INVARIANTS });
  } catch (e) {
    console.error("[GET /api/runs/:id/check]", e);
    return jsonError(503, "DATABASE_UNAVAILABLE", "The database could not be reached. Try again in a moment.");
  }
}
