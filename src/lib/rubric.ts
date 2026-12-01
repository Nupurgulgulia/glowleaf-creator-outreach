/**
 * Plain-English rubric for every outcome, keyed by the decision-table rule that produces it.
 * Shown on the dashboard and the run board so anyone can see why a creator ended where they did.
 */
export type OutcomeName = "CONFIRMED" | "DECLINED" | "NO_RESPONSE" | "ESCALATED";

export interface RubricRow {
  rule: string;
  when: string;
  then: string;
}

export const RUBRIC: Record<OutcomeName, { summary: string; rows: RubricRow[] }> = {
  CONFIRMED: {
    summary: "The creator agreed to a fee at or below the approved maximum.",
    rows: [
      { rule: "D3", when: "Says yes to the offer", then: "Confirmed at the offer: the standard fee, or the max fee if a counter was made" },
      { rule: "D4", when: "Asks for a fee at or below the standard fee", then: "Confirmed at their ask" },
      { rule: "D5", when: "Asks above the standard fee but at or below the max", then: "Confirmed at their ask" },
    ],
  },
  DECLINED: {
    summary: "The creator said no, asked too much, stayed unclear, or opted out.",
    rows: [
      { rule: "D1", when: "Asks not to be contacted (opt-out)", then: "Closed at once, marked do-not-contact, no reply sent" },
      { rule: "D7", when: "Still asks above the max after the one counter at max", then: "Polite no" },
      { rule: "D8", when: "Says no", then: "Closed; a polite note only if a counter had been made" },
      { rule: "D10", when: "Still unclear after the one clarification question", then: "Treated as a no" },
      { rule: "Hard stop", when: "Mid-negotiation (after a counter or clarification) when the time limit hits", then: "Closed as declined" },
    ],
  },
  NO_RESPONSE: {
    summary: "The creator never replied.",
    rows: [
      { rule: "D12 → D13", when: "No reply to the invitation, then no reply to the one reminder", then: "Closed, never contacted again" },
      { rule: "Hard stop", when: "Never replied by the time limit", then: "Closed as no response" },
    ],
  },
  ESCALATED: {
    summary: "The creator asked for something the brief doesn't cover, so a person decides.",
    rows: [
      { rule: "D2", when: "Asks for exclusivity", then: "ESCALATION email to the manager, optional hold note to the creator" },
      { rule: "D2", when: "Asks to reuse content in ads / paid media / whitelisting", then: "ESCALATION email to the manager, optional hold note to the creator" },
      { rule: "D2", when: "Asks for a payment advance, free products, extra or different deliverables, a deadline change, or a contract", then: "ESCALATION email to the manager, optional hold note to the creator" },
      { rule: "Safety", when: "An email fails the fee check or can't be delivered", then: "Handed to the manager instead of risking a wrong send" },
    ],
  },
};

export const OUTCOME_ORDER: OutcomeName[] = ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"];

export const PRIORITY_NOTE =
  "When one reply says several things, the first match wins: opt-out, then off-brief requests, then a fee, then yes/no, then a factual question (answered from the brief, at most twice: rule D15), then unclear. Auto-replies are ignored.";
