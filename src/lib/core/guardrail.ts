/**
 * C3 guardrail gate. The last check before any email reaches a creator. Pure and table-testable.
 * If anything upstream is wrong (policy bug, template bug, race), the message is blocked here.
 */
import type { TemplateKind } from "@/lib/mail/templates";

export interface GuardInvitation {
  invite_id: string;
  stage: string;
  outcome: string | null;
  do_not_contact: boolean;
  reminder_count: number;
  clarification_count: number;
  counter_count: number;
  info_answer_count?: number;
  standard_fee_snapshot: number;
  max_fee_snapshot: number;
  /** Set once a manager has decided an escalation (APPROVED / DECLINED). */
  resolution?: string | null;
}

export interface GuardMessage {
  kind: TemplateKind;
  to: string;
  subject: string;
  text: string;
}

export interface GuardContext {
  /** The creator's email on the roster snapshot for this run. */
  rosterEmail: string;
  /** A fee the creator named that is within the maximum and may be quoted back (CONFIRM at F). */
  creatorFee?: number | null;
}

export type GuardResult = { allow: true } | { allow: false; reason: string; feeViolation?: boolean };

/** Every amount written with a currency marker in an outgoing body: INR 12,000 / ₹12,000 / Rs. 12000 / Rs 1,20,000. */
export function feesInText(text: string): number[] {
  return [...text.matchAll(/(?:INR|₹|Rs\.?)\s?(\d[\d,]*)/gi)].map((m) => Number(m[1].replace(/,/g, "")));
}

export function allowedFees(inv: GuardInvitation, ctx: GuardContext): Set<number> {
  const s = new Set([inv.standard_fee_snapshot, inv.max_fee_snapshot]);
  if (ctx.creatorFee != null && ctx.creatorFee > 0 && ctx.creatorFee <= inv.max_fee_snapshot) s.add(ctx.creatorFee);
  return s;
}

const CREATOR_KINDS: TemplateKind[] = ["INVITE", "REMINDER", "CLARIFY", "COUNTER", "CONFIRM", "DECLINE", "HOLD", "INFO_ANSWER", "RESOLVE_CONFIRM", "RESOLVE_DECLINE"];
const RESOLVE_KINDS: TemplateKind[] = ["RESOLVE_CONFIRM", "RESOLVE_DECLINE"];

export function checkCreatorMessage(inv: GuardInvitation, msg: GuardMessage, ctx: GuardContext): GuardResult {
  if (!CREATOR_KINDS.includes(msg.kind)) return { allow: false, reason: `${msg.kind} is not a creator email` };
  if (msg.to.trim().toLowerCase() !== ctx.rosterEmail.trim().toLowerCase()) {
    return { allow: false, reason: `recipient ${msg.to} is not the roster email for ${inv.invite_id}` };
  }
  if (inv.do_not_contact) return { allow: false, reason: "creator asked not to be contacted" };
  if (!msg.subject.startsWith(`[${inv.invite_id}]`)) return { allow: false, reason: "subject does not start with the invite tag" };

  // A manager decision on an escalation is the one email allowed after the hold note, and only once.
  if (RESOLVE_KINDS.includes(msg.kind)) {
    if (inv.outcome !== "ESCALATED") return { allow: false, reason: "only an escalated invitation can be resolved" };
    if (inv.resolution) return { allow: false, reason: `escalation already resolved (${inv.resolution})` };
  } else if (inv.outcome !== null) {
    // Closed invitations get at most the one closing note that matches their outcome.
    const closingNote =
      (msg.kind === "CONFIRM" && inv.outcome === "CONFIRMED") ||
      (msg.kind === "DECLINE" && inv.outcome === "DECLINED") ||
      (msg.kind === "HOLD" && inv.outcome === "ESCALATED");
    if (!closingNote) return { allow: false, reason: `invitation is closed (${inv.outcome})` };
  }

  // Per-invitation contact budget.
  if (msg.kind === "INVITE" && inv.stage !== "QUEUED") return { allow: false, reason: "invitation already sent" };
  if (msg.kind === "REMINDER" && inv.reminder_count >= 1) return { allow: false, reason: "reminder budget used" };
  if (msg.kind === "CLARIFY" && inv.clarification_count >= 1) return { allow: false, reason: "clarification budget used" };
  if (msg.kind === "COUNTER" && inv.counter_count >= 1) return { allow: false, reason: "counter budget used" };
  if (msg.kind === "INFO_ANSWER" && (inv.info_answer_count ?? 0) >= 2) return { allow: false, reason: "info answer budget used" };

  // Every fee in the body must come from the roster (S, M) or be the creator's own F <= M.
  const allowed = allowedFees(inv, ctx);
  for (const fee of feesInText(msg.text)) {
    if (!allowed.has(fee)) return { allow: false, reason: `fee ${fee} is not in the allowed set`, feeViolation: true };
    if (fee > inv.max_fee_snapshot) return { allow: false, reason: `fee ${fee} exceeds max_fee`, feeViolation: true };
  }
  if (msg.kind === "COUNTER" && !feesInText(msg.text).includes(inv.max_fee_snapshot)) {
    return { allow: false, reason: "a counter must offer exactly max_fee", feeViolation: true };
  }
  return { allow: true };
}
