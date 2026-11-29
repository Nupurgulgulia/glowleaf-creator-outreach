/** Everything the dashboard charts need in one read: runs, one row per invitation, and email counts. */
import type { Db } from "@/lib/db/client";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

export interface DashInvitation {
  run_id: string;
  run_created_at: string;
  invite_id: string;
  creator_name: string;
  campaign: string;
  outcome: string | null;
  stage: string;
  agreed_fee: number | null;
  standard_fee: number;
  max_fee: number;
  reminder_count: number;
  clarification_count: number;
  counter_count: number;
  replied: boolean;
  closed_at: string | null;
  rule: string | null;
  reason: string | null;
  manager_email: string;
  escalation_reason: string | null;
  resolution: string | null;
  resolved_fee: number | null;
  resolved_at: string | null;
}

export async function getDashboard(db: Db, limitRuns = 500) {
  const runs = (
    await db.query<Record<string, unknown>>(
      `SELECT r.id, r.status, r.created_at, r.summary_sent_at, r.source_filename,
              count(i.invite_id)::int AS invitations,
              count(*) FILTER (WHERE i.invite_id IS NOT NULL AND i.outcome IS NULL)::int AS open,
              count(*) FILTER (WHERE i.outcome = 'CONFIRMED')::int AS confirmed,
              count(*) FILTER (WHERE i.outcome = 'DECLINED')::int AS declined,
              count(*) FILTER (WHERE i.outcome = 'NO_RESPONSE')::int AS no_response,
              count(*) FILTER (WHERE i.outcome = 'ESCALATED')::int AS escalated,
              coalesce(sum(i.agreed_fee) FILTER (WHERE i.outcome = 'CONFIRMED'), 0)::int AS agreed_total
         FROM runs r LEFT JOIN invitations i ON i.run_id = r.id
        GROUP BY r.id ORDER BY r.created_at DESC LIMIT $1`,
      [limitRuns],
    )
  ).rows.map((r) => ({ ...r, created_at: iso(r.created_at), summary_sent_at: iso(r.summary_sent_at) }));

  const invitations: DashInvitation[] = (
    await db.query<Record<string, unknown>>(
      `SELECT i.run_id, r.created_at AS run_created_at, i.invite_id, c.name AS creator_name, i.campaign, i.outcome, i.stage,
              i.agreed_fee, i.standard_fee_snapshot AS standard_fee, i.max_fee_snapshot AS max_fee,
              i.reminder_count, i.clarification_count, i.counter_count,
              EXISTS (SELECT 1 FROM messages m WHERE m.run_id = i.run_id AND m.invite_id = i.invite_id AND m.direction = 'IN') AS replied,
              cl.at AS closed_at, cl.rule, cl.payload->>'reason' AS reason,
              i.manager_email, i.escalation_reason, i.resolution, i.resolved_fee, i.resolved_at
         FROM invitations i
         JOIN runs r ON r.id = i.run_id
         JOIN creators c ON c.run_id = i.run_id AND c.creator_id = i.creator_id
         LEFT JOIN LATERAL (
           SELECT e.at, e.rule, e.payload FROM events e
            WHERE e.run_id = i.run_id AND e.invite_id = i.invite_id AND e.type LIKE 'CLOSED_%'
            ORDER BY e.at DESC, e.id DESC LIMIT 1) cl ON true
        WHERE i.run_id IN (SELECT id FROM runs ORDER BY created_at DESC LIMIT $1)
        ORDER BY r.created_at, i.invite_id`,
      [limitRuns],
    )
  ).rows.map((r) => ({
    ...(r as unknown as DashInvitation),
    run_created_at: iso(r.run_created_at)!,
    closed_at: iso(r.closed_at),
    resolved_at: iso(r.resolved_at),
  }));

  const emails = (
    await db.query<{ run_id: string; kind: string; status: string; n: number }>(
      `SELECT run_id, kind, status, count(*)::int AS n FROM messages WHERE direction = 'OUT' AND run_id IS NOT NULL
        GROUP BY run_id, kind, status`,
    )
  ).rows;

  return { generated_at: new Date().toISOString(), runs, invitations, emails };
}
