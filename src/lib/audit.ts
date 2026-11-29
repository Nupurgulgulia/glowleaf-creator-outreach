/** E3 audit log: every decision is written to `events` with the rule applied and why. */
import type { Queryable } from "@/lib/db/client";

export async function logEvent(
  q: Queryable,
  runId: string,
  inviteId: string | null,
  type: string,
  payload: Record<string, unknown> = {},
  rule: string | null = null,
): Promise<void> {
  await q.query(`INSERT INTO events (run_id, invite_id, type, rule, payload) VALUES ($1, $2, $3, $4, $5)`, [
    runId,
    inviteId,
    type,
    rule,
    JSON.stringify(payload),
  ]);
}
