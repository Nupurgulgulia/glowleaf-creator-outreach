/**
 * Conversation log. Every event in a run (emails sent and received, decisions, state changes, timers, failures) is one
 * append-only row in `events` with a per-run sequence number; a database trigger rejects UPDATE and DELETE.
 * Each entry is also written to the server log as one JSON line. Secrets are never logged.
 */
import type { Queryable } from "@/lib/db/client";

const SECRET_KEYS = /pass(word)?|secret|token|api[_-]?key|authorization/i;

function scrub(v: unknown, depth = 0): unknown {
  if (depth > 6 || v == null) return v;
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
  if (typeof v === "object") {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, SECRET_KEYS.test(k) ? "[redacted]" : scrub(x, depth + 1)]));
  }
  return v;
}

const quiet = () => process.env.VITEST === "true" || process.env.NODE_ENV === "test";

/** Appends one entry. `runId` may be null for mailbox-level entries (unmatched mail, inbox poll errors). */
export async function logEvent(
  q: Queryable,
  runId: string | null,
  inviteId: string | null,
  type: string,
  payload: Record<string, unknown> = {},
  rule: string | null = null,
): Promise<void> {
  const clean = scrub(payload) as Record<string, unknown>;
  let seq: number | null = null;
  if (runId) {
    // The run row's counter hands out 1, 2, 3... per run; its row lock serialises concurrent writers in one run.
    seq = (await q.query<{ seq: number }>(`UPDATE runs SET event_seq = event_seq + 1 WHERE id = $1 RETURNING event_seq AS seq`, [runId])).rows[0]?.seq ?? null;
  }
  // `at` comes from the database clock (clock_timestamp()), the same clock that stamps emails, so the two sort together.
  const row = (
    await q.query<{ at: Date | string }>(`INSERT INTO events (run_id, seq, invite_id, at, type, rule, payload) VALUES ($1, $2, $3, clock_timestamp(), $4, $5, $6) RETURNING at`, [
      runId,
      seq,
      inviteId,
      type,
      rule,
      JSON.stringify(clean),
    ])
  ).rows[0];
  if (!quiet()) {
    const at = row?.at instanceof Date ? row.at.toISOString() : String(row?.at ?? new Date().toISOString());
    console.log(JSON.stringify({ log: "glowleaf.event", at, run_id: runId, seq, invite_id: inviteId, type, rule, payload: clean }));
  }
}
