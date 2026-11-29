/** B3 run factory. One transaction: run, creator snapshot, invitations in QUEUED, the hard-stop timer. */
import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db/client";
import type { Creator, Invitation, ValidationError } from "@/lib/intake";
import { logEvent } from "@/lib/audit";
import { RUN_DEADLINE_S, type Timing } from "./timing";

export async function createRun(
  db: Db,
  creators: Creator[],
  invitations: Invitation[],
  timing: Timing,
  filename: string | null,
  now: Date = new Date(),
): Promise<string> {
  const runId = randomUUID();
  const deadline = new Date(now.getTime() + RUN_DEADLINE_S * 1000);
  const hardStop = new Date(now.getTime() + timing.hard_stop_s * 1000);
  const byId = new Map(creators.map((c) => [c.creator_id, c]));

  await db.tx(async (q) => {
    await q.query(
      `INSERT INTO runs (id, created_at, status, deadline_at, hard_stop_at, timing, source_filename)
       VALUES ($1, $2, 'RUNNING', $3, $4, $5, $6)`,
      [runId, now, deadline, hardStop, JSON.stringify(timing), filename],
    );
    for (const c of creators) {
      await q.query(
        `INSERT INTO creators (run_id, creator_id, name, email, niche, standard_fee, max_fee) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [runId, c.creator_id, c.name, c.email, c.niche, c.standard_fee, c.max_fee],
      );
    }
    for (const inv of invitations) {
      const c = byId.get(inv.creator_id)!; // guaranteed by the validator
      await q.query(
        `INSERT INTO invitations (run_id, invite_id, creator_id, campaign, product, deliverables, post_deadline, manager_email,
                                  stage, standard_fee_snapshot, max_fee_snapshot, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'QUEUED',$9,$10,$11)`,
        [runId, inv.invite_id, inv.creator_id, inv.campaign, inv.product, inv.deliverables, inv.post_deadline, inv.manager_email, c.standard_fee, c.max_fee, now],
      );
    }
    await q.query(`INSERT INTO timers (run_id, invite_id, type, due_at) VALUES ($1, '*', 'HARD_STOP', $2)`, [runId, hardStop]);
    await logEvent(q, runId, null, "RUN_CREATED", {
      filename,
      creators: creators.length,
      invitations: invitations.length,
      timing,
      deadline_at: deadline.toISOString(),
      hard_stop_at: hardStop.toISOString(),
    });
  });
  return runId;
}

/** A rejected upload is kept for the record, with its full error report. */
export async function recordRejectedRun(db: Db, errors: ValidationError[], filename: string | null): Promise<string> {
  const runId = randomUUID();
  await db.tx(async (q) => {
    await q.query(`INSERT INTO runs (id, status, source_filename, error_report) VALUES ($1, 'REJECTED', $2, $3)`, [
      runId,
      filename,
      JSON.stringify(errors),
    ]);
    await logEvent(q, runId, null, "RUN_REJECTED", { filename, errors: errors.length });
  });
  return runId;
}
