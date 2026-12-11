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
/** A run still open this long after its hard stop is history: close it quietly instead of emailing anyone now. */
const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

export async function advanceRun(db: Db, runId: string, now: Date = new Date()): Promise<AdvanceResult> {
  const out: AdvanceResult = { invites_sent: 0, timers_fired: 0, hard_stopped: 0, completed: false };
  const run = (await db.query<{ status: string; hard_stop_at: Date | null }>(`SELECT status, hard_stop_at FROM runs WHERE id = $1`, [runId])).rows[0];
  if (!run || run.status !== "RUNNING") return out;
  const clock = () => now;

  const stopAt = run.hard_stop_at ? new Date(run.hard_stop_at).getTime() : null;
  const stopped = stopAt !== null && now.getTime() >= stopAt;
  if (stopAt !== null && now.getTime() - stopAt > STALE_AFTER_MS) {
    out.hard_stopped = await abandonRun(db, runId, now);
    out.completed = true;
    return out;
  }

  // After the hard stop nothing more goes to creators: no invitations, reminders or counters.
  if (!stopped) out.invites_sent = await sendQueuedInvites(db, runId, clock);

  // Due waits (reminders and cut-offs), oldest first.
  const due = stopped ? [] : (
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
  if (stopped) {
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

/** Closes everything in a long-expired run without sending any email, including the summary. */
async function abandonRun(db: Db, runId: string, now: Date): Promise<number> {
  return db.tx(async (q) => {
    const closed = await q.query(
      `UPDATE invitations SET stage = 'CLOSED', outcome = 'NO_RESPONSE', version = version + 1, updated_at = $2
        WHERE run_id = $1 AND outcome IS NULL RETURNING invite_id`,
      [runId, now],
    );
    await q.query(`UPDATE timers SET cancelled = true WHERE run_id = $1 AND done_at IS NULL`, [runId]);
    await q.query(`UPDATE runs SET status = 'COMPLETE' WHERE id = $1 AND status = 'RUNNING'`, [runId]);
    await logEvent(q, runId, null, "RUN_ABANDONED", { reason: "hard stop passed long ago; closed with no emails", closed: closed.rows.length });
    return closed.rows.length;
  });
}
