/**
 * Step 4 of the run flow: send every QUEUED invitation. Safe to call repeatedly and concurrently
 * (upload request, tick worker, page polls): each invitation is claimed with FOR UPDATE SKIP LOCKED
 * and only a QUEUED row can be sent, so nobody gets two invitations.
 */
import type { Db, Queryable } from "@/lib/db/client";
import { logEvent } from "@/lib/audit";
import { checkCreatorMessage, type GuardInvitation } from "@/lib/core/guardrail";
import { composeLog, draftCreatorEmail } from "@/lib/core/drafting";
import { deliver, replyToFor } from "@/lib/mail/outbox";

interface QueuedRow extends GuardInvitation {
  run_id: string;
  creator_id: string;
  campaign: string;
  niche: string | null;
  offered_fee: number | null;
  product: string;
  deliverables: string;
  post_deadline: string;
  name: string;
  email: string;
  reminder_after_s: number;
}

const BATCH = 5;

export async function sendQueuedInvites(db: Db, runId: string, now: () => Date = () => new Date()): Promise<number> {
  let sent = 0;
  // Small parallel batches respect provider rate limits and Vercel function time.
  for (;;) {
    const ids = await db.query<{ invite_id: string }>(
      `SELECT invite_id FROM invitations WHERE run_id = $1 AND stage = 'QUEUED' ORDER BY invite_id LIMIT $2`,
      [runId, BATCH],
    );
    if (ids.rows.length === 0) break;
    const results = await Promise.all(ids.rows.map((r) => sendOne(db, runId, r.invite_id, now)));
    const progressed = results.filter(Boolean).length;
    sent += progressed;
    if (progressed === 0) break; // all claimed by another worker
  }
  return sent;
}

async function sendOne(db: Db, runId: string, inviteId: string, now: () => Date): Promise<boolean> {
  return db.tx(async (q) => {
    const res = await q.query<QueuedRow>(
      `SELECT i.*, c.name, c.email, c.niche, (r.timing->>'reminder_after_s')::float AS reminder_after_s
         FROM invitations i
         JOIN creators c ON c.run_id = i.run_id AND c.creator_id = i.creator_id
         JOIN runs r ON r.id = i.run_id
        WHERE i.run_id = $1 AND i.invite_id = $2 AND i.stage = 'QUEUED'
        FOR UPDATE OF i SKIP LOCKED`,
      [runId, inviteId],
    );
    const inv = res.rows[0];
    if (!inv) return false;

    const fee = inv.standard_fee_snapshot; // R1: the first offer is always the standard fee on file
    const draft = await draftCreatorEmail(q, inv, "INVITE", fee);
    const msg = draft.msg;
    await logEvent(q, runId, inviteId, "EMAIL_COMPOSED", composeLog(draft), "R1");
    const guard = checkCreatorMessage(inv, { ...msg, to: inv.email }, { rosterEmail: inv.email });
    if (!guard.allow) {
      await logEvent(q, runId, inviteId, "GUARDRAIL_BLOCK", { kind: msg.kind, reason: guard.reason });
      await escalate(q, runId, inviteId, `Invitation blocked by guardrail: ${guard.reason}`, now());
      return true;
    }

    const result = await deliver(q, {
      runId,
      inviteId,
      to: inv.email,
      subject: msg.subject,
      text: msg.text,
      kind: msg.kind,
      replyTo: await replyToFor(runId, inviteId),
    });

    if (result.status === "FAILED") {
      await logEvent(q, runId, inviteId, "SEND_FAILED", { kind: msg.kind, error: result.error });
      await escalate(q, runId, inviteId, `Invitation email could not be delivered: ${result.error}`, now());
      return true;
    }

    const t = now();
    await q.query(
      `UPDATE invitations SET stage = 'AWAITING_REPLY', offered_fee = $3, version = version + 1, updated_at = $4
        WHERE run_id = $1 AND invite_id = $2`,
      [runId, inviteId, fee, t],
    );
    const due = new Date(t.getTime() + inv.reminder_after_s * 1000);
    await q.query(
      `INSERT INTO timers (run_id, invite_id, type, due_at) VALUES ($1, $2, 'REMINDER', $3)
       ON CONFLICT (run_id, invite_id, type) DO NOTHING`,
      [runId, inviteId, due],
    );
    await logEvent(q, runId, inviteId, "INVITE_SENT", { fee, to: inv.email, status: result.status, reminder_due_at: due.toISOString() }, "R1");
    return true;
  });
}

/** Closes an invitation as ESCALATED. The manager email itself is added with the escalation template in step 4. */
async function escalate(q: Queryable, runId: string, inviteId: string, reason: string, t: Date) {
  await q.query(
    `UPDATE invitations SET stage = 'CLOSED', outcome = 'ESCALATED', escalation_reason = $3, version = version + 1, updated_at = $4
      WHERE run_id = $1 AND invite_id = $2`,
    [runId, inviteId, reason, t],
  );
  await q.query(`UPDATE timers SET cancelled = true WHERE run_id = $1 AND invite_id = $2 AND done_at IS NULL`, [runId, inviteId]);
  await logEvent(q, runId, inviteId, "ESCALATED", { reason });
}
