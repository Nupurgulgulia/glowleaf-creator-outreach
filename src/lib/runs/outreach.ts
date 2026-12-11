/**
 * Step 4 of the run flow: send every QUEUED invitation. Safe to call repeatedly and concurrently
 * (upload request, tick worker, page polls): each invitation is claimed by one worker at a time and only a QUEUED
 * row can be sent, so nobody gets two invitations. Nothing is sent once the run's hard stop has passed.
 */
import type { Db } from "@/lib/db/client";
import { logEvent } from "@/lib/audit";
import { checkCreatorMessage, type GuardInvitation } from "@/lib/core/guardrail";
import { composeLog, draftCreatorEmail } from "@/lib/core/drafting";
import { processEvent } from "@/lib/core/executor";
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
/** A claim older than this belongs to a worker that died; another worker takes the invitation over. */
const LEASE = "3 minutes";

export async function sendQueuedInvites(db: Db, runId: string, now: () => Date = () => new Date()): Promise<number> {
  let sent = 0;
  // Small parallel batches respect provider rate limits and Vercel function time.
  for (;;) {
    const ids = await db.query<{ invite_id: string }>(
      `SELECT i.invite_id FROM invitations i JOIN runs r ON r.id = i.run_id
        WHERE i.run_id = $1 AND i.stage = 'QUEUED'
          AND r.status = 'RUNNING' AND (r.hard_stop_at IS NULL OR r.hard_stop_at > $3)
          AND (i.send_claimed_at IS NULL OR i.send_claimed_at < clock_timestamp() - interval '${LEASE}')
        ORDER BY i.invite_id LIMIT $2`,
      [runId, BATCH, now()],
    );
    if (ids.rows.length === 0) break;
    const results = await Promise.all(
      ids.rows.map((r) =>
        sendOne(db, runId, r.invite_id, now).catch((e) => {
          // The claim stays until the lease ends, then the invitation is retried.
          console.error(`[outreach] ${runId} ${r.invite_id}`, e);
          return false;
        }),
      ),
    );
    const progressed = results.filter(Boolean).length;
    sent += progressed;
    if (progressed === 0) break; // all claimed by another worker, or failing
  }
  return sent;
}

/**
 * Claim, then draft and send with no transaction open (a model call plus SMTP can take many seconds), then record.
 * The outbox row is committed before the send, so a retry after a crash finds it and does not send twice.
 */
async function sendOne(db: Db, runId: string, inviteId: string, now: () => Date): Promise<boolean> {
  const claim = await db.query(
    `UPDATE invitations SET send_claimed_at = clock_timestamp()
      WHERE run_id = $1 AND invite_id = $2 AND stage = 'QUEUED'
        AND (send_claimed_at IS NULL OR send_claimed_at < clock_timestamp() - interval '${LEASE}')
      RETURNING invite_id`,
    [runId, inviteId],
  );
  if (claim.rows.length === 0) return false;

  const inv = (
    await db.query<QueuedRow>(
      `SELECT i.*, c.name, c.email, c.niche, (r.timing->>'reminder_after_s')::float AS reminder_after_s
         FROM invitations i
         JOIN creators c ON c.run_id = i.run_id AND c.creator_id = i.creator_id
         JOIN runs r ON r.id = i.run_id
        WHERE i.run_id = $1 AND i.invite_id = $2`,
      [runId, inviteId],
    )
  ).rows[0];

  const fee = inv.standard_fee_snapshot; // R1: the first offer is always the standard fee on file
  const draft = await draftCreatorEmail(db, inv, "INVITE", fee);
  const msg = draft.msg;
  await logEvent(db, runId, inviteId, "EMAIL_COMPOSED", composeLog(draft), "R1");
  // The manager is told by email, like any other escalation.
  const escalate = (error: string) => processEvent(db, runId, inviteId, { type: "DELIVERY_FAILED", error }, undefined, now);

  const guard = checkCreatorMessage(inv, { ...msg, to: inv.email }, { rosterEmail: inv.email });
  if (!guard.allow) {
    await logEvent(db, runId, inviteId, "GUARDRAIL_BLOCK", { kind: msg.kind, reason: guard.reason });
    await escalate(`blocked by guardrail: ${guard.reason}`);
    return true;
  }

  const result = await deliver(db, {
    runId,
    inviteId,
    to: inv.email,
    subject: msg.subject,
    text: msg.text,
    kind: msg.kind,
    replyTo: await replyToFor(runId, inviteId),
  });

  if (result.status === "FAILED") {
    await logEvent(db, runId, inviteId, "SEND_FAILED", { kind: msg.kind, error: result.error });
    await escalate(result.error ?? "unknown error");
    return true;
  }

  await db.tx(async (q) => {
    const t = now();
    // Conditional: a very fast reply may already have moved the invitation on.
    const moved = await q.query(
      `UPDATE invitations SET stage = 'AWAITING_REPLY', offered_fee = $3, version = version + 1, updated_at = $4
        WHERE run_id = $1 AND invite_id = $2 AND stage = 'QUEUED' RETURNING invite_id`,
      [runId, inviteId, fee, t],
    );
    if (moved.rows.length === 0) return;
    const due = new Date(t.getTime() + inv.reminder_after_s * 1000);
    await q.query(
      `INSERT INTO timers (run_id, invite_id, type, due_at) VALUES ($1, $2, 'REMINDER', $3)
       ON CONFLICT (run_id, invite_id, type) DO NOTHING`,
      [runId, inviteId, due],
    );
    await logEvent(q, runId, inviteId, "INVITE_SENT", { fee, to: inv.email, status: result.status, reminder_due_at: due.toISOString() }, "R1");
  });
  return true;
}
