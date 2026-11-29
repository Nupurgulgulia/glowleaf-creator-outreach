import { checkCreatorMessage, type GuardInvitation } from "@/lib/core/guardrail";
import type { TemplateKind } from "@/lib/mail/templates";

/** Runs the guardrail on a minimal escalated-style invitation with a decision email of the given kind. */
export function checkGuard(over: Partial<GuardInvitation>, kind: TemplateKind) {
  const inv: GuardInvitation = {
    invite_id: "INV-001",
    stage: "CLOSED",
    outcome: null,
    do_not_contact: false,
    reminder_count: 0,
    clarification_count: 0,
    counter_count: 0,
    standard_fee_snapshot: 10000,
    max_fee_snapshot: 14000,
    ...over,
  };
  return checkCreatorMessage(inv, { kind, to: "a@b.com", subject: "[INV-001] Re: Glow", text: "Hi" }, { rosterEmail: "a@b.com" });
}
