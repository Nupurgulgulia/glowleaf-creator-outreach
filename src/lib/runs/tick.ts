/**
 * C5 tick worker. Finds runs with work due and advances each one. Each tick handles a small batch of runs
 * so it stays well inside Vercel's function time limit; the next tick (or any page poll) picks up the rest.
 */
import type { Db } from "@/lib/db/client";
import { advanceRun, type AdvanceResult } from "./advance";

export const RUNS_PER_TICK = 10;

export async function tickDue(db: Db, now: Date = new Date(), limit = RUNS_PER_TICK) {
  const runs = (
    await db.query<{ id: string }>(
      `SELECT r.id FROM runs r
        WHERE r.status = 'RUNNING' AND (
              r.hard_stop_at <= $1
           OR EXISTS (SELECT 1 FROM timers t WHERE t.run_id = r.id AND t.done_at IS NULL AND NOT t.cancelled AND t.due_at <= $1 AND t.type <> 'HARD_STOP')
           OR EXISTS (SELECT 1 FROM invitations i WHERE i.run_id = r.id AND i.stage = 'QUEUED')
           OR NOT EXISTS (SELECT 1 FROM invitations i WHERE i.run_id = r.id AND i.outcome IS NULL))
        ORDER BY r.created_at LIMIT $2`,
      [now, limit],
    )
  ).rows;

  const results: (AdvanceResult & { run_id: string; error?: string })[] = [];
  for (const r of runs) {
    try {
      results.push({ run_id: r.id, ...(await advanceRun(db, r.id, now)) });
    } catch (e) {
      // One bad run must not stop the others; it is retried on the next tick.
      console.error(`[tick] run ${r.id}`, e);
      results.push({ run_id: r.id, invites_sent: 0, timers_fired: 0, hard_stopped: 0, completed: false, error: (e as Error).message });
    }
  }
  return { runs: results.length, results };
}
