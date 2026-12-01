/**
 * C1 invitation state machine. Pure: (invitation, event) -> (row changes, actions).
 * The executor applies the result inside one transaction with the invitation row locked.
 *
 * Waits: after any email that expects an answer (invite, counter, clarification) the executor schedules
 * one wait. While the single reminder is unused that wait is a REMINDER, afterwards a CUTOFF.
 * A reminder budget of 1 applies across all waits of an invitation.
 */
import { assertDecisionSafe, decide, type Decision, type PolicyFlags } from "./policy";
import type { Classification, EscalationCategory, InvitationState, Outcome, Rule, Stage } from "./types";
import { escalationCategoryOf } from "@/lib/language/rules";

export type MachineEvent =
  | { type: "REPLY"; classification: Classification; text: string; meta?: Record<string, unknown> }
  | { type: "REMINDER_DUE" }
  | { type: "CUTOFF_DUE" }
  | { type: "HARD_STOP" }
  | { type: "DELIVERY_FAILED"; error: string };

export type CreatorKind = "CONFIRM" | "COUNTER" | "CLARIFY" | "REMINDER" | "DECLINE" | "HOLD" | "INFO_ANSWER";

export interface Patch {
  stage?: Stage;
  outcome?: Outcome;
  agreed_fee?: number;
  offered_fee?: number;
  reminder_count?: number;
  clarification_count?: number;
  counter_count?: number;
  do_not_contact?: boolean;
  escalation_reason?: string;
  escalation_category?: EscalationCategory;
  info_answer_count?: number;
}

export interface Transition {
  rule: Rule;
  reason: string;
  /** True when the event changes nothing (auto-reply, late reply, stale timer). */
  ignored: boolean;
  patch: Patch;
  creatorMessage: { kind: CreatorKind; fee?: number; topics?: string[] } | null;
  escalation: { reason: string; quote: string | null; terms: string[] } | null;
  /** Schedule the next wait (REMINDER or CUTOFF) after this transition. */
  scheduleWait: boolean;
  /** Cancel every pending wait timer for this invitation. */
  cancelTimers: boolean;
  decision?: Decision;
}

const base = (rule: Rule, reason: string): Transition => ({
  rule,
  reason,
  ignored: false,
  patch: {},
  creatorMessage: null,
  escalation: null,
  scheduleWait: false,
  cancelTimers: false,
});

const ignore = (rule: Rule, reason: string): Transition => ({ ...base(rule, reason), ignored: true });

const close = (outcome: Outcome): Patch => ({ stage: "CLOSED", outcome });

export function transition(inv: InvitationState, ev: MachineEvent, flags: PolicyFlags): Transition {
  const closed = inv.outcome !== null || inv.stage === "CLOSED";

  switch (ev.type) {
    case "REPLY":
      return onReply(inv, ev, flags);

    case "REMINDER_DUE": {
      if (closed || inv.stage === "QUEUED") return ignore("D14", "stale reminder timer");
      if (inv.reminder_count >= 1) return onCutoff(inv); // budget used: treat as the final cut-off
      const t = base("D12", "no reply within the wait; sending the one reminder");
      t.patch = { reminder_count: 1 };
      t.creatorMessage = { kind: "REMINDER", fee: inv.offered_fee ?? inv.standard_fee };
      t.scheduleWait = true; // now a CUTOFF, since the reminder is used
      return t;
    }

    case "CUTOFF_DUE":
      if (closed || inv.stage === "QUEUED") return ignore("D14", "stale cut-off timer");
      return onCutoff(inv);

    case "HARD_STOP": {
      if (closed) return ignore("D14", "already closed at the hard stop");
      // Silent invitations close as NO_RESPONSE; ones mid-negotiation or mid-clarification as DECLINED.
      const outcome: Outcome = inv.stage === "AWAITING_REPLY" || inv.stage === "QUEUED" ? "NO_RESPONSE" : "DECLINED";
      const t = base("T_HARD_STOP", `hard stop reached while ${inv.stage}; closed as ${outcome}`);
      t.patch = close(outcome);
      t.cancelTimers = true;
      return t;
    }

    case "DELIVERY_FAILED": {
      if (closed) return ignore("D14", "delivery failure after close");
      const reason = `An email to the creator could not be delivered: ${ev.error}`;
      const t = base("T_DELIVERY_FAILED", reason);
      t.patch = { ...close("ESCALATED"), escalation_reason: reason, escalation_category: "delivery_failure" };
      t.escalation = { reason, quote: null, terms: [] };
      t.cancelTimers = true;
      return t;
    }
  }
}

function onCutoff(inv: InvitationState): Transition {
  if (inv.stage === "AWAITING_REPLY") {
    const t = base("D13", "still silent after the reminder; closing, never contacted again");
    t.patch = close("NO_RESPONSE");
    t.cancelTimers = true;
    return t;
  }
  const why = inv.stage === "AWAITING_COUNTER_REPLY" ? "no acceptance of the counter" : "no clear answer after the clarification";
  const t = base(inv.stage === "AWAITING_CLARIFICATION" ? "D10" : "D7", `${why}; treated as a no`);
  t.patch = close("DECLINED");
  t.cancelTimers = true;
  return t;
}

function onReply(inv: InvitationState, ev: Extract<MachineEvent, { type: "REPLY" }>, flags: PolicyFlags): Transition {
  const d = decide(inv, ev.classification, flags);
  assertDecisionSafe(inv, d);
  const quote = ev.text.trim().slice(0, 1500) || null;

  switch (d.type) {
    case "IGNORE":
      return { ...ignore(d.rule, d.reason), decision: d };

    case "OPT_OUT": {
      const t = base(d.rule, d.reason);
      t.patch = { ...close("DECLINED"), do_not_contact: true };
      t.cancelTimers = true; // and no acknowledgement email
      return { ...t, decision: d };
    }

    case "ESCALATE": {
      const t = base(d.rule, d.reason);
      t.patch = { ...close("ESCALATED"), escalation_reason: d.reason, escalation_category: escalationCategoryOf(d.terms) };
      t.escalation = { reason: d.reason, quote, terms: d.terms };
      t.creatorMessage = flags.holdNoteEnabled ? { kind: "HOLD" } : null;
      t.cancelTimers = true;
      return { ...t, decision: d };
    }

    case "CONFIRM": {
      const t = base(d.rule, d.reason);
      t.patch = { ...close("CONFIRMED"), agreed_fee: d.fee };
      t.creatorMessage = { kind: "CONFIRM", fee: d.fee };
      t.cancelTimers = true;
      return { ...t, decision: d };
    }

    case "COUNTER": {
      const t = base(d.rule, d.reason);
      t.patch = { stage: "AWAITING_COUNTER_REPLY", offered_fee: d.fee, counter_count: 1 };
      t.creatorMessage = { kind: "COUNTER", fee: d.fee };
      t.cancelTimers = true;
      t.scheduleWait = true;
      return { ...t, decision: d };
    }

    case "DECLINE": {
      const t = base(d.rule, d.reason);
      t.patch = close("DECLINED");
      t.creatorMessage = d.politeNo ? { kind: "DECLINE", fee: inv.max_fee } : null;
      t.cancelTimers = true;
      return { ...t, decision: d };
    }

    case "INFO": {
      // Answer from the brief, restate the offer, keep waiting (the stage does not change).
      const t = base(d.rule, d.reason);
      t.patch = { info_answer_count: (inv.info_answer_count ?? 0) + 1 };
      t.creatorMessage = { kind: "INFO_ANSWER", fee: inv.offered_fee ?? inv.standard_fee, topics: d.topics };
      t.cancelTimers = true;
      t.scheduleWait = true;
      return { ...t, decision: d };
    }

    case "CLARIFY": {
      const t = base(d.rule, d.reason);
      t.patch = { stage: "AWAITING_CLARIFICATION", clarification_count: 1 };
      t.creatorMessage = { kind: "CLARIFY", fee: inv.offered_fee ?? inv.standard_fee };
      t.cancelTimers = true;
      t.scheduleWait = true;
      return { ...t, decision: d };
    }
  }
}
