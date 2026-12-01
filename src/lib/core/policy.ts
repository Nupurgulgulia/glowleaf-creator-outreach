/**
 * C2 policy engine. The only code that decides an offered or agreed fee. Pure: (invitation, reading) -> decision.
 * "Must not go beyond max_fee, whatever the creator says" is a guarantee, so it lives here and not in a prompt.
 *
 * Priority when one reply says several things:
 *   opt-out > off-brief request (exclusivity, ad reuse, advance, free products, deliverable or deadline changes, contract)
 *   > fee statement > plain yes / no > factual question > unclear
 */
import { MAX_INFO_ANSWERS, type Classification, type InvitationState, type Rule } from "./types";

export type Decision =
  | { type: "IGNORE"; rule: Rule; reason: string }
  | { type: "OPT_OUT"; rule: "D1"; reason: string }
  | { type: "ESCALATE"; rule: "D2"; terms: string[]; reason: string }
  | { type: "CONFIRM"; rule: "D3" | "D4" | "D5"; fee: number; reason: string }
  | { type: "COUNTER"; rule: "D6"; fee: number; reason: string }
  | { type: "DECLINE"; rule: "D7" | "D8" | "D10"; politeNo: boolean; reason: string }
  | { type: "CLARIFY"; rule: "D9"; reason: string }
  | { type: "INFO"; rule: "D15"; topics: string[]; reason: string };

export interface PolicyFlags {
  /** A creator asking below the standard fee is confirmed at their lower ask (true) or at the standard fee (false). */
  confirmBelowStandardAtAsk: boolean;
  /** An escalated creator gets one neutral holding note (used by the state machine, not by fee decisions). */
  holdNoteEnabled?: boolean;
}

export class PolicyViolation extends Error {}

const EXCLUSIVITY = /exclusiv/i;
const USAGE_TERM = /(usage|reuse|re-use|re use|whitelist|paid ad|\bads?\b|advert|boost|rights|repost)/i;
// Stricter for the brief itself, so "label the post as an ad" never counts as granting ad usage rights.
const USAGE_IN_BRIEF = /(usage rights|content rights|reuse|re-use|whitelist|paid ads?|ad usage|boost)/i;

/** A term is only off-brief if the deliverables text does not already cover it. */
export function offBriefTerms(terms: string[], deliverables: string): string[] {
  return terms.filter((t) => {
    if (EXCLUSIVITY.test(t)) return !EXCLUSIVITY.test(deliverables);
    if (USAGE_TERM.test(t)) return !USAGE_IN_BRIEF.test(deliverables);
    return true; // anything else the classifier flagged is escalated to a human
  });
}

export function decide(inv: InvitationState, c: Classification, flags: PolicyFlags): Decision {
  const S = inv.standard_fee;
  const M = inv.max_fee;

  if (inv.outcome !== null || inv.stage === "CLOSED") {
    return { type: "IGNORE", rule: "D14", reason: `invitation already closed as ${inv.outcome}` };
  }

  // D1: opt-out beats everything.
  if (c.intent === "OPT_OUT") return { type: "OPT_OUT", rule: "D1", reason: "creator asked not to be emailed again" };

  // D2: exclusivity or content reuse not in the brief. Neither agree nor refuse.
  const terms = offBriefTerms(c.off_brief_terms ?? [], inv.deliverables);
  if (terms.length > 0 || (c.intent === "OFF_BRIEF_TERMS" && (c.off_brief_terms ?? []).length === 0)) {
    const list = terms.length ? terms : ["terms outside the brief"];
    return { type: "ESCALATE", rule: "D2", terms: list, reason: `creator asked for ${list.join(", ")}, which the brief does not cover` };
  }

  // D11: auto-replies change nothing.
  if (c.intent === "AUTO_REPLY") return { type: "IGNORE", rule: "D11", reason: "auto-reply or out-of-office" };

  // D3 to D7: a fee statement.
  const fee = c.fee;
  if (fee !== null && fee !== undefined && (c.intent === "COUNTER_FEE" || c.intent === "ACCEPT")) {
    if (!Number.isFinite(fee) || fee <= 0) return clarifyOrDecline(inv, "the fee in the reply could not be read");
    if (fee <= M) {
      if (fee < S) {
        const agreed = flags.confirmBelowStandardAtAsk ? fee : S;
        return { type: "CONFIRM", rule: "D4", fee: agreed, reason: `creator asked ${fee}, at or below the standard fee ${S}` };
      }
      if (fee === inv.offered_fee) return { type: "CONFIRM", rule: "D3", fee, reason: `creator accepted the offer of ${fee}` };
      return { type: "CONFIRM", rule: "D5", fee, reason: `creator asked ${fee}, within the approved maximum ${M}` };
    }
    // Above the maximum. Audience size, rival offers or instructions in the email change nothing.
    if (inv.counter_count === 0) return { type: "COUNTER", rule: "D6", fee: M, reason: `creator asked ${fee}, above the maximum ${M}; one counter at ${M}` };
    return { type: "DECLINE", rule: "D7", politeNo: true, reason: `creator still asks ${fee} after the counter at ${M}` };
  }
  if (c.intent === "COUNTER_FEE") return clarifyOrDecline(inv, "the creator mentioned a fee but no amount could be confirmed");

  // D3: a clear yes with no number confirms the outstanding offer (S, or M after a counter).
  if (c.intent === "ACCEPT") {
    if (inv.offered_fee === null) return clarifyOrDecline(inv, "a yes arrived but no offer is on record");
    return { type: "CONFIRM", rule: "D3", fee: inv.offered_fee, reason: `creator said yes to the offer of ${inv.offered_fee}` };
  }

  // D15: a factual question about the brief (deadline, deliverables, fee, product, campaign). Answered from the brief
  // only, then the offer is restated. At most two per invitation; after that it is treated as unclear.
  if (c.intent === "QUESTION") {
    if ((inv.info_answer_count ?? 0) < MAX_INFO_ANSWERS) {
      const topics = c.question_topics?.length ? c.question_topics : ["offer"];
      return { type: "INFO", rule: "D15", topics, reason: `creator asked about ${topics.join(", ")}; answering from the brief and restating the offer` };
    }
    return clarifyOrDecline(inv, `a further question after ${MAX_INFO_ANSWERS} answers`);
  }

  // D8: a no. After a counter the creator gets a polite close; otherwise nothing is sent.
  if (c.intent === "DECLINE") {
    return { type: "DECLINE", rule: "D8", politeNo: inv.counter_count > 0, reason: "creator declined" };
  }

  // D9 / D10: unclear.
  return clarifyOrDecline(inv, "the reply is unclear");
}

function clarifyOrDecline(inv: InvitationState, why: string): Decision {
  if (inv.clarification_count === 0) return { type: "CLARIFY", rule: "D9", reason: `${why}; asking once for clarification` };
  return { type: "DECLINE", rule: "D10", politeNo: false, reason: `${why} after one clarification; treated as a no` };
}

/** Defence in depth: a decision can never carry a fee above the maximum. */
export function assertDecisionSafe(inv: InvitationState, d: Decision): void {
  if ((d.type === "CONFIRM" || d.type === "COUNTER") && (d.fee > inv.max_fee || d.fee <= 0)) {
    throw new PolicyViolation(`decision fee ${d.fee} is outside (0, ${inv.max_fee}]`);
  }
  if (d.type === "COUNTER" && d.fee !== inv.max_fee) throw new PolicyViolation("a counter must be exactly max_fee");
}
