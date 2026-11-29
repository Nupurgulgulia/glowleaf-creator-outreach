/** Shared types for the orchestration core (C1 state machine, C2 policy engine). */

export type Intent = "ACCEPT" | "COUNTER_FEE" | "DECLINE" | "OFF_BRIEF_TERMS" | "OPT_OUT" | "UNCLEAR" | "AUTO_REPLY";

/** D2 classifier output. The policy engine only trusts `fee` after the classifier's cross-checks. */
export interface Classification {
  intent: Intent;
  fee: number | null;
  off_brief_terms: string[];
  confidence: number;
  evidence: string;
}

export type Outcome = "CONFIRMED" | "DECLINED" | "NO_RESPONSE" | "ESCALATED";

/** Waiting states. CLOSED always carries an outcome. */
export type Stage = "QUEUED" | "AWAITING_REPLY" | "AWAITING_COUNTER_REPLY" | "AWAITING_CLARIFICATION" | "CLOSED";

export interface InvitationState {
  invite_id: string;
  stage: Stage;
  outcome: Outcome | null;
  offered_fee: number | null;
  agreed_fee: number | null;
  standard_fee: number;
  max_fee: number;
  reminder_count: number;
  clarification_count: number;
  counter_count: number;
  do_not_contact: boolean;
  deliverables: string;
}

/** Decision-table row ids from the design (D1 to D14) plus timer rules. */
export type Rule =
  | "D1" | "D2" | "D3" | "D4" | "D5" | "D6" | "D7" | "D8" | "D9" | "D10" | "D11" | "D12" | "D13" | "D14"
  | "T_HARD_STOP" | "T_DELIVERY_FAILED";
