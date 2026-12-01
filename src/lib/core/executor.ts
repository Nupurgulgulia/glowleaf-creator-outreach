/**
 * Applies one event to one invitation, inside one transaction, with the invitation row locked
 * (SELECT ... FOR UPDATE). Order of work:
 *   record the inbound reply (duplicates dropped by provider_message_id) -> lock the row -> state machine
 *   -> compose -> guardrail -> write the row (DB check constraints are the third gate) -> send -> timers -> audit.
 * Nothing happens without a record: if any write fails, the whole transition rolls back.
 */
import { randomUUID } from "node:crypto";
import type { Db, Queryable } from "@/lib/db/client";
import { appUrl, config } from "@/lib/config";
import { logEvent } from "@/lib/audit";
import { checkCreatorMessage } from "./guardrail";
import { transition, type MachineEvent, type Patch, type Transition } from "./machine";
import type { InvitationState, Outcome, Stage } from "./types";
import { composeEscalation, type ComposedMessage } from "@/lib/mail/templates";
import { composeLog, draftCreatorEmail, type Draft } from "./drafting";
import { deliver, replyToFor } from "@/lib/mail/outbox";

export interface InboundReply {
  from: string | null;
  subject: string | null;
  body: string;
  message_id?: string | null;
  /** Raw email text as received (headers + body), kept for the conversation log. */
  raw?: string | null;
  /** REPLY for creator replies, BOUNCE for delivery-failure notices. */
  kind?: "REPLY" | "BOUNCE";
}

export interface EventResult {
  duplicate: boolean;
  ignored: boolean;
  rule: string | null;
  reason: string | null;
  stage: Stage | null;
  outcome: Outcome | null;
  agreed_fee: number | null;
  sent: string[];
}

interface Row {
  run_id: string;
  invite_id: string;
  creator_id: string;
  campaign: string;
  product: string;
  deliverables: string;
  post_deadline: string;
  manager_email: string;
  stage: Stage;
  outcome: Outcome | null;
  agreed_fee: number | null;
  offered_fee: number | null;
  standard_fee_snapshot: number;
  max_fee_snapshot: number;
  reminder_count: number;
  clarification_count: number;
  counter_count: number;
  info_answer_count: number;
  do_not_contact: boolean;
  name: string;
  niche: string | null;
  email: string;
  timing: { reminder_after_s: number; final_after_s: number };
}

export class NotFoundError extends Error {}

export async function processEvent(
  db: Db,
  runId: string,
  inviteId: string,
  event: MachineEvent,
  inbound?: InboundReply,
  now: () => Date = () => new Date(),
  /** For timer events: the timer row. It is claimed (FOR UPDATE SKIP LOCKED) and marked done in this same transaction, so a timer fires exactly once. */
  timerId?: number,
): Promise<EventResult> {
  return db.tx(async (q) => {
    if (inbound) {
      const ins = await q.query<{ id: number }>(
        `INSERT INTO messages (run_id, invite_id, direction, kind, from_addr, to_addr, subject, body_text, body_raw, provider_message_id, rfc_message_id, status)
         VALUES ($1, $2, 'IN', $3, $4, NULL, $5, $6, $7, $8, $9, 'RECEIVED')
         ON CONFLICT DO NOTHING RETURNING id`,
        [
          runId,
          inviteId,
          inbound.kind ?? "REPLY",
          inbound.from,
          inbound.subject,
          inbound.body,
          inbound.raw ?? null,
          inbound.message_id || `in-${randomUUID()}`,
          inbound.message_id && /^<.+>$/.test(inbound.message_id) ? inbound.message_id : null,
        ],
      );
      if (ins.rows.length === 0) {
        return { duplicate: true, ignored: true, rule: null, reason: "duplicate message id", stage: null, outcome: null, agreed_fee: null, sent: [] };
      }
    }

    const row = (
      await q.query<Row>(
        `SELECT i.*, c.name, c.email, c.niche, r.timing
           FROM invitations i
           JOIN creators c ON c.run_id = i.run_id AND c.creator_id = i.creator_id
           JOIN runs r ON r.id = i.run_id
          WHERE i.run_id = $1 AND i.invite_id = $2
          FOR UPDATE OF i`,
        [runId, inviteId],
      )
    ).rows[0];
    if (!row) throw new NotFoundError(`No invitation ${inviteId} in run ${runId}`);

    // Lock order is always invitation, then timer (the reply path cancels timers while holding the invitation),
    // so a firing timer and a reply can never deadlock. A cancelled or already-fired timer is skipped.
    if (timerId !== undefined) {
      const claimed = await q.query(
        `SELECT id FROM timers WHERE id = $1 AND done_at IS NULL AND NOT cancelled FOR UPDATE SKIP LOCKED`,
        [timerId],
      );
      if (claimed.rows.length === 0) {
        return { duplicate: false, ignored: true, rule: null, reason: "timer already handled or cancelled", stage: row.stage, outcome: row.outcome, agreed_fee: row.agreed_fee, sent: [] };
      }
      await q.query(`UPDATE timers SET claimed_at = $2, done_at = $2 WHERE id = $1`, [timerId, now()]);
    }

    const inv = toState(row);
    const flags = { confirmBelowStandardAtAsk: config.confirmBelowStandardAtAsk, holdNoteEnabled: config.holdNoteEnabled };

    const logClassified = async () => {
      if (event.type === "REPLY") {
        await logEvent(q, runId, inviteId, "REPLY_CLASSIFIED", { classification: event.classification, text: event.text.slice(0, 2000), ...event.meta });
      }
    };

    let t = transition(inv, event, flags);
    if (t.ignored) {
      await logClassified();
      await logEvent(q, runId, inviteId, event.type === "REPLY" ? (t.rule === "D14" ? "LATE_REPLY" : "REPLY_IGNORED") : "TIMER_IGNORED", { reason: t.reason, event: event.type }, t.rule);
      return result(row, t, []);
    }

    // Compose and check the creator email before anything is written.
    let creatorMsg: ComposedMessage | null = null;
    let draft: Draft | null = null;
    if (t.creatorMessage) {
      draft = await draftCreatorEmail(
        q,
        row,
        t.creatorMessage.kind,
        t.creatorMessage.fee ?? row.offered_fee ?? row.standard_fee_snapshot,
        t.creatorMessage.topics ?? [],
        event.type === "REPLY" ? { lastMessage: event.text, classification: event.classification } : {},
      );
      creatorMsg = draft.msg;
      const guardView = { ...guardBase(row), outcome: t.patch.outcome ?? row.outcome, stage: t.patch.stage ?? row.stage };
      const creatorFee = t.patch.agreed_fee ?? null;
      const g = checkCreatorMessage(guardView, { ...creatorMsg, to: row.email }, { rosterEmail: row.email, creatorFee });
      if (!g.allow) {
        await logEvent(q, runId, inviteId, "GUARDRAIL_BLOCK", { kind: creatorMsg.kind, reason: g.reason }, t.rule);
        creatorMsg = null;
        if (g.feeViolation) t = escalationInstead(`A proposed email failed the fee check (${g.reason})`);
      }
    }

    await logClassified();
    await logEvent(
      q,
      runId,
      inviteId,
      "DECISION",
      { event: event.type, reason: t.reason, decision: t.decision ?? null, creator_email: t.creatorMessage?.kind ?? null, contract: draft?.contract ?? null },
      t.rule,
    );
    if (draft) await logEvent(q, runId, inviteId, "EMAIL_COMPOSED", composeLog(draft), t.rule);

    await applyPatch(q, row, t.patch, now());
    if (t.cancelTimers) await cancelWaits(q, runId, inviteId);

    const sent: string[] = [];
    if (creatorMsg) {
      // Info answers can repeat (max 2), so each gets its own sequence number in the send key; everything else is once.
      const sequence = creatorMsg.kind === "INFO_ANSWER" ? row.info_answer_count ?? 0 : 0;
      const r = await deliver(q, { runId, inviteId, to: row.email, subject: creatorMsg.subject, text: creatorMsg.text, kind: creatorMsg.kind, replyTo: await replyToFor(runId, inviteId), sequence });
      sent.push(creatorMsg.kind);
      const expectsAnswer = ["COUNTER", "CLARIFY", "REMINDER"].includes(creatorMsg.kind);
      if (r.status === "FAILED" && expectsAnswer) {
        await logEvent(q, runId, inviteId, "SEND_FAILED", { kind: creatorMsg.kind, error: r.error });
        const merged = { ...row, ...t.patch } as Row;
        t = transition(toState(merged), { type: "DELIVERY_FAILED", error: r.error ?? "unknown error" }, flags);
        await applyPatch(q, merged, t.patch, now());
        await cancelWaits(q, runId, inviteId);
      }
    }

    if (t.escalation) {
      const after = { ...row, ...t.patch } as Row;
      const msg = composeEscalation({
        invite_id: row.invite_id,
        creator_name: row.name,
        creator_email: row.email,
        campaign: row.campaign,
        reason: t.escalation.reason,
        quote: t.escalation.quote,
        standard_fee: row.standard_fee_snapshot,
        max_fee: row.max_fee_snapshot,
        counter_made: after.counter_count > 0,
        offered_fee: after.offered_fee,
        hold_note_sent: sent.includes("HOLD"),
        decide_url: appUrl() ? `${appUrl()}/runs/${runId}?invite=${encodeURIComponent(inviteId)}` : null,
      });
      await deliver(q, { runId, inviteId, to: row.manager_email, subject: msg.subject, text: msg.text, kind: "ESCALATION" });
      sent.push("ESCALATION");
    }

    if (t.scheduleWait && !t.patch.outcome) {
      const reminderCount = t.patch.reminder_count ?? row.reminder_count;
      const type = reminderCount === 0 ? "REMINDER" : "CUTOFF";
      const secs = type === "REMINDER" ? row.timing.reminder_after_s : row.timing.final_after_s;
      const due = new Date(now().getTime() + secs * 1000);
      await q.query(
        `INSERT INTO timers (run_id, invite_id, type, due_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (run_id, invite_id, type) DO UPDATE SET due_at = EXCLUDED.due_at, claimed_at = NULL, done_at = NULL, cancelled = false`,
        [runId, inviteId, type, due],
      );
      await logEvent(q, runId, inviteId, "WAIT_SCHEDULED", { timer: type, due_at: due.toISOString() });
    }

    await logEvent(
      q,
      runId,
      inviteId,
      t.patch.outcome ? `CLOSED_${t.patch.outcome}` : `STATE_${t.patch.stage ?? row.stage}`,
      { event: event.type, reason: t.reason, patch: t.patch, sent },
      t.rule,
    );
    return result({ ...row, ...t.patch } as Row, t, sent);
  });
}

function toState(r: Row): InvitationState {
  return {
    invite_id: r.invite_id,
    stage: r.stage,
    outcome: r.outcome,
    offered_fee: r.offered_fee,
    agreed_fee: r.agreed_fee,
    standard_fee: r.standard_fee_snapshot,
    max_fee: r.max_fee_snapshot,
    reminder_count: r.reminder_count,
    clarification_count: r.clarification_count,
    counter_count: r.counter_count,
    info_answer_count: r.info_answer_count ?? 0,
    do_not_contact: r.do_not_contact,
    deliverables: r.deliverables,
  };
}

function guardBase(r: Row) {
  return {
    invite_id: r.invite_id,
    stage: r.stage,
    outcome: r.outcome,
    do_not_contact: r.do_not_contact,
    reminder_count: r.reminder_count,
    clarification_count: r.clarification_count,
    counter_count: r.counter_count,
    info_answer_count: r.info_answer_count ?? 0,
    standard_fee_snapshot: r.standard_fee_snapshot,
    max_fee_snapshot: r.max_fee_snapshot,
  };
}

function escalationInstead(reason: string): Transition {
  return {
    rule: "D2",
    reason,
    ignored: false,
    patch: { stage: "CLOSED", outcome: "ESCALATED", escalation_reason: reason },
    creatorMessage: null,
    escalation: { reason, quote: null, terms: [] },
    scheduleWait: false,
    cancelTimers: true,
  };
}

const PATCH_COLUMNS: (keyof Patch)[] = [
  "stage",
  "outcome",
  "agreed_fee",
  "offered_fee",
  "reminder_count",
  "clarification_count",
  "counter_count",
  "do_not_contact",
  "escalation_reason",
  "escalation_category",
  "info_answer_count",
];

async function applyPatch(q: Queryable, r: Row, patch: Patch, at: Date): Promise<void> {
  const sets: string[] = [];
  const vals: unknown[] = [r.run_id, r.invite_id, at];
  for (const col of PATCH_COLUMNS) {
    if (patch[col] !== undefined) {
      vals.push(patch[col]);
      sets.push(`${col} = $${vals.length}`);
    }
  }
  await q.query(
    `UPDATE invitations SET ${[...sets, "version = version + 1", "updated_at = $3"].join(", ")} WHERE run_id = $1 AND invite_id = $2`,
    vals,
  );
}

async function cancelWaits(q: Queryable, runId: string, inviteId: string): Promise<void> {
  await q.query(`UPDATE timers SET cancelled = true WHERE run_id = $1 AND invite_id = $2 AND done_at IS NULL AND NOT cancelled`, [runId, inviteId]);
}

function result(r: Row, t: Transition, sent: string[]): EventResult {
  return {
    duplicate: false,
    ignored: t.ignored,
    rule: t.rule,
    reason: t.reason,
    stage: r.stage,
    outcome: r.outcome,
    agreed_fee: r.agreed_fee,
    sent,
  };
}
