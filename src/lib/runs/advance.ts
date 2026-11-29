/**
 * Moves one run forward to `now`: send queued invitations, fire due timers, apply the hard stop,
 * then check for completion. Idempotent and safe to run concurrently, so it is called from everywhere:
 * the scheduler tick, every status read (GET /api/runs/{id}), every UI poll and every reply.
 * A missed scheduler run therefore delays things by seconds, not hours.
 */
import type { Db } from "@/lib/db/client";
import { processEvent } from "@/lib/core/executor";
import { logEvent } from "@/lib/audit";
import { sendQueuedInvites } from "./outreach";
import { maybeComplete } from "./completion";

export interface AdvanceResult {
  invites_sent: number;
  timers_fired: number;
  hard_stopped: number;
  completed: boolean;
}

const TIMER_BATCH = 50;

export async function advanceRun(db: Db, runId: string, now: Date = new Date()): Promise<AdvanceResult> {
  const out: AdvanceResult = { invites_sent: 0, timers_fired: 0, hard_stopped: 0, completed: false };
  const run = (await db.query<{ status: string; hard_stop_at: Date | null }>(`SELECT status, hard_stop_at FROM runs WHERE id = $1`, [runId])).rows[0];
  if (!run || run.status !== "RUNNING") return out;
  const clock = () => now;

  out.invites_sent = await sendQueuedInvites(db, runId, clock);

  // Due waits (reminders and cut-offs), oldest first.
  const due = (
    await db.query<{ id: number; invite_id: string; type: "REMINDER" | "CUTOFF" }>(
      `SELECT id, invite_id, type FROM timers
        WHERE run_id = $1 AND invite_id <> '*' AND type IN ('REMINDER', 'CUTOFF')
          AND done_at IS NULL AND NOT cancelled AND due_at <= $2
        ORDER BY due_at, id LIMIT $3`,
      [runId, now, TIMER_BATCH],
    )
  ).rows;
  for (const t of due) {
    const r = await processEvent(db, runId, t.invite_id, { type: t.type === "REMINDER" ? "REMINDER_DUE" : "CUTOFF_DUE" }, undefined, clock, t.id);
    if (r.rule) out.timers_fired++;
  }

  // Hard stop: everything still open is closed (silent -> NO_RESPONSE, mid-negotiation -> DECLINED), no emails.
  if (run.hard_stop_at && now.getTime() >= new Date(run.hard_stop_at).getTime()) {
    const fired = await db.query(
      `UPDATE timers SET claimed_at = $2, done_at = $2 WHERE run_id = $1 AND type = 'HARD_STOP' AND done_at IS NULL RETURNING id`,
      [runId, now],
    );
    if (fired.rows.length) await logEvent(db, runId, null, "HARD_STOP", { at: now.toISOString() });
    const open = (await db.query<{ invite_id: string }>(`SELECT invite_id FROM invitations WHERE run_id = $1 AND outcome IS NULL ORDER BY invite_id`, [runId])).rows;
    for (const i of open) {
      const r = await processEvent(db, runId, i.invite_id, { type: "HARD_STOP" }, undefined, clock);
      if (!r.ignored) out.hard_stopped++;
    }
  }

  out.completed = await maybeComplete(db, runId, now);
  return out;
}
