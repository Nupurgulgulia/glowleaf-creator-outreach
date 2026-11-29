/**
 * Opportunistic progress. Called on every upload, status read and UI poll, so a run keeps moving
 * even if the external scheduler never fires. Step 6 adds due timers and the completion detector here.
 */
import type { Db } from "@/lib/db/client";
import { sendQueuedInvites } from "./outreach";

export async function advanceRun(db: Db, runId: string): Promise<void> {
  const run = (await db.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [runId])).rows[0];
  if (!run || run.status !== "RUNNING") return;
  await sendQueuedInvites(db, runId);
}
