/**
 * Manager decisions on escalated invitations. The app never decides an off-brief request itself; this is how the
 * manager does it from the run board:
 *   APPROVE at a fee F (1 <= F <= max): the creator gets one confirmation at exactly F.
 *   DECLINE: the creator gets one polite close with no fee in it.
 * The outcome stays ESCALATED (it is what the manager summary reported); the decision is recorded beside it.
 * Same gates as every other creator email: row lock, guardrail, DB check constraint, outbox, audit log.
 * If the email cannot be sent, nothing is recorded and the manager can simply try again.
 */
import type { Db } from "@/lib/db/client";
import { logEvent } from "@/lib/audit";
import { checkCreatorMessage } from "./guardrail";
import { composeResolveConfirm, composeResolveDecline } from "@/lib/mail/templates";
import { deliver, replyToFor } from "@/lib/mail/outbox";

export type Decision = "APPROVE" | "DECLINE";

export class ResolveError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ResolveResult {
  run_id: string;
  invite_id: string;
  outcome: "ESCALATED";
  resolution: "APPROVED" | "DECLINED";
  resolved_fee: number | null;
  resolved_at: string;
  email: { kind: string; to: string; subject: string; status: string };
}

interface Row {
  invite_id: string;
  stage: string;
  outcome: string | null;
  do_not_contact: boolean;
  reminder_count: number;
  clarification_count: number;
  counter_count: number;
  standard_fee_snapshot: number;
  max_fee_snapshot: number;
  resolution: string | null;
  product: string;
  deliverables: string;
  post_deadline: string;
  name: string;
  email: string;
}

export async function resolveEscalation(
  db: Db,
  runId: string,
  inviteId: string,
  input: { decision: Decision; fee?: number | null; note?: string | null },
  now: () => Date = () => new Date(),
): Promise<ResolveResult> {
  if (input.decision !== "APPROVE" && input.decision !== "DECLINE") {
    throw new ResolveError(400, "BAD_DECISION", 'decision must be "APPROVE" or "DECLINE".');
  }

  return db.tx(async (q) => {
    const row = (
      await q.query<Row>(
        `SELECT i.*, c.name, c.email
           FROM invitations i JOIN creators c ON c.run_id = i.run_id AND c.creator_id = i.creator_id
          WHERE i.run_id = $1 AND i.invite_id = $2
          FOR UPDATE OF i`,
        [runId, inviteId],
      )
    ).rows[0];
    if (!row) throw new ResolveError(404, "INVITATION_NOT_FOUND", `No invitation ${inviteId} in run ${runId}.`);
    if (row.outcome !== "ESCALATED") {
      throw new ResolveError(409, "NOT_ESCALATED", `${inviteId} is ${row.outcome ?? "still open"}; only escalated invitations need a manager decision.`);
    }
    if (row.resolution) throw new ResolveError(409, "ALREADY_RESOLVED", `${inviteId} was already ${row.resolution.toLowerCase()}.`);
    if (row.do_not_contact) throw new ResolveError(409, "DO_NOT_CONTACT", `${inviteId} asked not to be contacted.`);

    let fee: number | null = null;
    if (input.decision === "APPROVE") {
      fee = Number(input.fee);
      if (!Number.isInteger(fee) || fee <= 0) throw new ResolveError(400, "BAD_FEE", "Give the fee to confirm as a whole number of rupees.");
      if (fee > row.max_fee_snapshot) {
        throw new ResolveError(422, "FEE_ABOVE_MAX", `INR ${fee.toLocaleString("en-IN")} is above the approved maximum of INR ${row.max_fee_snapshot.toLocaleString("en-IN")} for ${inviteId}.`);
      }
    }

    const slots = { invite_id: row.invite_id, creator_name: row.name, product: row.product, deliverables: row.deliverables, post_deadline: row.post_deadline };
    const msg = input.decision === "APPROVE" ? composeResolveConfirm({ ...slots, fee: fee! }) : composeResolveDecline(slots);
    const guard = checkCreatorMessage(row, { ...msg, to: row.email }, { rosterEmail: row.email, creatorFee: fee });
    if (!guard.allow) {
      await logEvent(q, runId, inviteId, "GUARDRAIL_BLOCK", { kind: msg.kind, reason: guard.reason });
      throw new ResolveError(422, "BLOCKED_BY_GUARDRAIL", `The email was blocked by the safety check: ${guard.reason}.`);
    }

    const at = now();
    const resolution = input.decision === "APPROVE" ? "APPROVED" : "DECLINED";
    const note = input.note?.toString().slice(0, 500) || null;
    // Write first so the DB constraint (fee <= max, escalated only) is checked before anything is sent.
    await q.query(
      `UPDATE invitations SET resolution = $3, resolved_fee = $4, resolved_at = $5, resolution_note = $6, version = version + 1, updated_at = $5
        WHERE run_id = $1 AND invite_id = $2`,
      [runId, inviteId, resolution, fee, at, note],
    );
    const sent = await deliver(q, { runId, inviteId, to: row.email, subject: msg.subject, text: msg.text, kind: msg.kind, replyTo: await replyToFor(runId, inviteId) });
    if (sent.status === "FAILED") {
      // Roll back the decision so the manager can try again; the idempotency key prevents a double send.
      throw new ResolveError(502, "SEND_FAILED", `The email to the creator could not be sent (${sent.error}). Nothing was recorded; try again.`);
    }
    await logEvent(
      q,
      runId,
      inviteId,
      resolution === "APPROVED" ? "MANAGER_APPROVED" : "MANAGER_DECLINED",
      { reason: resolution === "APPROVED" ? `manager approved the request at ${fee}` : "manager declined the request", fee, note, sent: [msg.kind] },
      "MANAGER",
    );
    return {
      run_id: runId,
      invite_id: inviteId,
      outcome: "ESCALATED",
      resolution,
      resolved_fee: fee,
      resolved_at: at.toISOString(),
      email: { kind: msg.kind, to: row.email, subject: msg.subject, status: sent.status },
    };
  });
}
