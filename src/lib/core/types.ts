/** Shared types for the orchestration core (C1 state machine, C2 policy engine). */

export type Intent = "ACCEPT" | "COUNTER_FEE" | "DECLINE" | "QUESTION" | "OFF_BRIEF_TERMS" | "OPT_OUT" | "UNCLEAR" | "AUTO_REPLY";

export type Language = "en" | "hinglish";

/** Topics a creator can ask about that the brief answers. */
export type QuestionTopic = "deadline" | "deliverables" | "fee" | "product" | "campaign";

/** D2 classifier output. The policy engine only trusts `fee` after the classifier's cross-checks. */
export interface Classification {
  intent: Intent;
  fee: number | null;
  off_brief_terms: string[];
  confidence: number;
  evidence: string;
  /** For QUESTION: what the creator asked about. */
  question_topics?: string[];
  /** Up to 3 specific things the creator said that a reply should acknowledge. */
  key_points?: string[];
  language?: Language;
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
  info_answer_count?: number;
  do_not_contact: boolean;
  deliverables: string;
}

/** Decision-table row ids from the design (D1 to D15) plus timer rules. D15 = answer a factual question. */
export type Rule =
  | "D1" | "D2" | "D3" | "D4" | "D5" | "D6" | "D7" | "D8" | "D9" | "D10" | "D11" | "D12" | "D13" | "D14" | "D15"
  | "T_HARD_STOP" | "T_DELIVERY_FAILED";

/** Categories for escalations, recorded on the invitation and shown to the manager. */
export type EscalationCategory =
  | "exclusivity"
  | "usage_rights"
  | "payment_advance"
  | "free_products"
  | "extra_deliverables"
  | "deadline_change"
  | "contract"
  | "delivery_failure"
  | "other";

export const MAX_INFO_ANSWERS = 2;
