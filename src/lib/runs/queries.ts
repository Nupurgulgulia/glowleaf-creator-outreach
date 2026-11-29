/** Read models for the API and the run board. */
import type { Db } from "@/lib/db/client";

export const OUTCOMES = ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"] as const;

export interface InvitationView {
  invite_id: string;
  creator_id: string;
  creator_name: string;
  creator_email: string;
  campaign: string;
  product: string;
  deliverables: string;
  post_deadline: string;
  manager_email: string;
  stage: string;
  outcome: string | null;
  agreed_fee: number | null;
  offered_fee: number | null;
  standard_fee: number;
  max_fee: number;
  reminder_count: number;
  clarification_count: number;
  counter_count: number;
  do_not_contact: boolean;
  escalation_reason: string | null;
  resolution: string | null;
  resolved_fee: number | null;
  resolved_at: string | null;
  resolution_note: string | null;
  updated_at: string;
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

export async function getRunView(db: Db, runId: string) {
  const run = (await db.query<Record<string, unknown>>(`SELECT * FROM runs WHERE id = $1`, [runId])).rows[0];
  if (!run) return null;

  const invs = (
    await db.query<Record<string, unknown>>(
      `SELECT i.*, c.name AS creator_name, c.email AS creator_email
         FROM invitations i JOIN creators c ON c.run_id = i.run_id AND c.creator_id = i.creator_id
        WHERE i.run_id = $1 ORDER BY i.invite_id`,
      [runId],
    )
  ).rows;

  const invitations: InvitationView[] = invs.map((r) => ({
    invite_id: r.invite_id as string,
    creator_id: r.creator_id as string,
    creator_name: r.creator_name as string,
    creator_email: r.creator_email as string,
    campaign: r.campaign as string,
    product: r.product as string,
    deliverables: r.deliverables as string,
    post_deadline: r.post_deadline as string,
    manager_email: r.manager_email as string,
    stage: r.stage as string,
    outcome: (r.outcome as string) ?? null,
    agreed_fee: (r.agreed_fee as number) ?? null,
    offered_fee: (r.offered_fee as number) ?? null,
    standard_fee: r.standard_fee_snapshot as number,
    max_fee: r.max_fee_snapshot as number,
    reminder_count: r.reminder_count as number,
    clarification_count: r.clarification_count as number,
    counter_count: r.counter_count as number,
    do_not_contact: r.do_not_contact as boolean,
    escalation_reason: (r.escalation_reason as string) ?? null,
    resolution: (r.resolution as string) ?? null,
    resolved_fee: (r.resolved_fee as number) ?? null,
    resolved_at: iso(r.resolved_at),
    resolution_note: (r.resolution_note as string) ?? null,
    updated_at: iso(r.updated_at)!,
  }));

  const counts: Record<string, number> = { OPEN: 0, CONFIRMED: 0, DECLINED: 0, NO_RESPONSE: 0, ESCALATED: 0 };
  for (const i of invitations) counts[i.outcome ?? "OPEN"]++;

  const events = (
    await db.query<Record<string, unknown>>(
      `SELECT id, invite_id, at, type, rule, payload FROM events WHERE run_id = $1 ORDER BY at, id`,
      [runId],
    )
  ).rows.map((e) => ({ ...e, at: iso(e.at) }));

  return {
    run_id: run.id as string,
    status: run.status as string,
    created_at: iso(run.created_at),
    deadline_at: iso(run.deadline_at),
    hard_stop_at: iso(run.hard_stop_at),
    summary_sent_at: iso(run.summary_sent_at),
    source_filename: (run.source_filename as string) ?? null,
    timing: run.timing,
    errors: run.error_report ?? null,
    counts,
    invitations,
    events,
  };
}

export async function getOutbox(db: Db, runId: string) {
  const exists = (await db.query(`SELECT 1 FROM runs WHERE id = $1`, [runId])).rows.length > 0;
  if (!exists) return null;
  const rows = (
    await db.query<Record<string, unknown>>(
      `SELECT id, invite_id, direction, kind, from_addr, to_addr, subject, body_text, status, error, delivered_to, created_at
         FROM messages WHERE run_id = $1 ORDER BY created_at, id`,
      [runId],
    )
  ).rows;
  return rows.map((m) => ({
    id: m.id,
    invite_id: m.invite_id,
    direction: m.direction,
    kind: m.kind,
    from: m.from_addr,
    to: m.to_addr,
    subject: m.subject,
    body: m.body_text,
    status: m.status,
    error: m.error,
    delivered_to: m.delivered_to,
    time: iso(m.created_at),
  }));
}

export async function listRuns(db: Db, limit = 20) {
  const rows = (
    await db.query<Record<string, unknown>>(
      `SELECT r.id, r.status, r.created_at, r.source_filename,
              (SELECT count(*)::int FROM invitations i WHERE i.run_id = r.id) AS invitations,
              (SELECT count(*)::int FROM invitations i WHERE i.run_id = r.id AND i.outcome IS NULL) AS open,
              (SELECT count(*)::int FROM invitations i WHERE i.run_id = r.id AND i.outcome = 'CONFIRMED') AS confirmed,
              (SELECT count(*)::int FROM invitations i WHERE i.run_id = r.id AND i.outcome = 'DECLINED') AS declined,
              (SELECT count(*)::int FROM invitations i WHERE i.run_id = r.id AND i.outcome = 'NO_RESPONSE') AS no_response,
              (SELECT count(*)::int FROM invitations i WHERE i.run_id = r.id AND i.outcome = 'ESCALATED') AS escalated,
              (SELECT coalesce(sum(agreed_fee), 0)::int FROM invitations i WHERE i.run_id = r.id AND i.outcome = 'CONFIRMED') AS agreed_total,
              r.summary_sent_at
         FROM runs r ORDER BY r.created_at DESC LIMIT $1`,
      [limit],
    )
  ).rows;
  return rows.map((r) => ({ ...r, created_at: iso(r.created_at), summary_sent_at: r.summary_sent_at ? iso(r.summary_sent_at) : null }));
}
