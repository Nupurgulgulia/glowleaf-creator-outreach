/**
 * D3 message composer. Fixed templates with named slots only. No model-written sentence is ever sent.
 * Remaining creator templates (REMINDER, CLARIFY, COUNTER, CONFIRM, DECLINE, HOLD) arrive in step 4.
 */
import type { ValidationError } from "@/lib/intake";

export type TemplateKind =
  | "INVITE"
  | "REMINDER"
  | "CLARIFY"
  | "COUNTER"
  | "CONFIRM"
  | "DECLINE"
  | "HOLD"
  | "INFO_ANSWER"
  | "RESOLVE_CONFIRM"
  | "RESOLVE_DECLINE"
  | "ESCALATION"
  | "SUMMARY"
  | "FILE_ERROR";

export interface ComposedMessage {
  kind: TemplateKind;
  subject: string;
  text: string;
}

export const FILE_ERROR_SUBJECT = "Creator outreach file problem: nothing was sent";

/** INR 10,000 / INR 1,20,000 (Indian digit grouping). */
export function formatFee(n: number): string {
  return `INR ${n.toLocaleString("en-IN")}`;
}

export function creatorTag(inviteId: string): string {
  return `[${inviteId}]`;
}

/** Slots shared by every creator-facing template. */
export interface CreatorSlots {
  invite_id: string;
  creator_name: string;
  product: string;
  deliverables: string;
  post_deadline: string;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || "there";
}

export function composeInvite(s: CreatorSlots & { fee: number }): ComposedMessage {
  return {
    kind: "INVITE",
    subject: `${creatorTag(s.invite_id)} Collaboration invite: ${s.product}`,
    text: [
      `Hi ${firstName(s.creator_name)},`,
      "",
      `We would love to work with you on ${s.product}.`,
      "",
      `What we need: ${s.deliverables}`,
      `Post by: ${s.post_deadline}`,
      `Fee: ${formatFee(s.fee)}`,
      "",
      "Reply yes to accept, or tell us the fee that works for you.",
      "Please label the post as an ad, as ASCI guidelines require.",
      "",
      "Thank you,",
      senderName(),
    ].join("\n"),
  };
}

/** Sender name on every creator email (SENDER_NAME, default "Team Glowleaf"). */
export function senderName(): string {
  return (typeof process !== "undefined" && process.env?.SENDER_NAME?.trim()) || "Team Glowleaf";
}
const signOffLines = () => ["", "Thank you,", senderName()];

export function composeReminder(s: CreatorSlots & { fee: number }): ComposedMessage {
  return {
    kind: "REMINDER",
    subject: `${creatorTag(s.invite_id)} Reminder: ${s.product}`,
    text: [
      `Hi ${firstName(s.creator_name)},`,
      "",
      `A gentle nudge on our invite: ${formatFee(s.fee)} for ${s.deliverables} by ${s.post_deadline}.`,
      "A quick yes or no would help us plan.",
      ...signOffLines(),
    ].join("\n"),
  };
}

export function composeClarify(s: CreatorSlots & { fee: number }): ComposedMessage {
  return {
    kind: "CLARIFY",
    subject: `${creatorTag(s.invite_id)} Quick check: ${s.product}`,
    text: [
      `Hi ${firstName(s.creator_name)},`,
      "",
      `We want to get this right. We can offer ${formatFee(s.fee)} for ${s.deliverables} by ${s.post_deadline}.`,
      "Could you reply yes, no, or the fee you have in mind?",
      ...signOffLines(),
    ].join("\n"),
  };
}

export function composeCounter(s: CreatorSlots & { fee: number }): ComposedMessage {
  return {
    kind: "COUNTER",
    subject: `${creatorTag(s.invite_id)} Re: ${s.product}`,
    text: [
      `Hi ${firstName(s.creator_name)},`,
      "",
      `Thank you for coming back to us. The most we can offer for this campaign is ${formatFee(s.fee)} for ${s.deliverables} by ${s.post_deadline}.`,
      "If that works, just reply yes.",
      ...signOffLines(),
    ].join("\n"),
  };
}

export function composeConfirm(s: CreatorSlots & { fee: number }): ComposedMessage {
  return {
    kind: "CONFIRM",
    subject: `${creatorTag(s.invite_id)} Confirmed: ${s.product}`,
    text: [
      `Hi ${firstName(s.creator_name)},`,
      "",
      `Agreed at ${formatFee(s.fee)} for ${s.deliverables}, posted by ${s.post_deadline}.`,
      "Our brand manager will follow up with next steps.",
      ...signOffLines(),
    ].join("\n"),
  };
}

export function composeDecline(s: CreatorSlots & { maxFee?: number }): ComposedMessage {
  return {
    kind: "DECLINE",
    subject: `${creatorTag(s.invite_id)} Re: ${s.product}`,
    text: [
      `Hi ${firstName(s.creator_name)},`,
      "",
      `Thank you for taking the time to consider ${s.product}. We are not able to move further on the fee for this campaign, so we will leave this one here.`,
      "Thank you again for your interest, and all the best with your content.",
      ...signOffLines(),
    ].join("\n"),
  };
}

const TOPIC_ANSWERS: Record<string, (s: CreatorSlots & { fee: number }) => string> = {
  deadline: (s) => `The post should go live by ${s.post_deadline}.`,
  deliverables: (s) => `The deliverables are ${s.deliverables}.`,
  fee: (s) => `The fee for this collaboration is ${formatFee(s.fee)}.`,
  product: (s) => `The collaboration is for ${s.product}.`,
  campaign: (s) => `This is for our ${s.product} campaign.`,
};

/** INFO_ANSWER: answers only from the brief, then restates the offer with one call to action. */
export function composeInfoAnswer(s: CreatorSlots & { fee: number; topics: string[] }): ComposedMessage {
  const answers = [...new Set(s.topics)].map((t) => TOPIC_ANSWERS[t]?.(s)).filter((x): x is string => Boolean(x));
  return {
    kind: "INFO_ANSWER",
    subject: `${creatorTag(s.invite_id)} Re: ${s.product}`,
    text: [
      `Hi ${firstName(s.creator_name)},`,
      "",
      "Thanks for the question, happy to clarify.",
      ...(answers.length ? answers : ["I will check that with the team and come back to you."]),
      "",
      `To recap the offer: ${formatFee(s.fee)} for ${s.deliverables}, posted by ${s.post_deadline}.`,
      "If that works for you, just reply yes and we will lock it in.",
      ...signOffLines(),
    ].join("\n"),
  };
}

export function composeHold(s: CreatorSlots): ComposedMessage {
  return {
    kind: "HOLD",
    subject: `${creatorTag(s.invite_id)} Re: ${s.product}`,
    text: [
      `Hi ${firstName(s.creator_name)},`,
      "",
      "Thanks for asking. That one is a decision for our brand manager, who will come back to you directly.",
      ...signOffLines(),
    ].join("\n"),
  };
}

/** Manager approved an escalated request: confirm at the fee the manager chose (never above max). */
export function composeResolveConfirm(s: CreatorSlots & { fee: number }): ComposedMessage {
  return {
    kind: "RESOLVE_CONFIRM",
    subject: `${creatorTag(s.invite_id)} Confirmed: ${s.product}`,
    text: [
      `Hi ${firstName(s.creator_name)},`,
      "",
      "Thanks for waiting while our brand manager looked at your request. We are happy to go ahead.",
      `Agreed at ${formatFee(s.fee)} for ${s.deliverables}, posted by ${s.post_deadline}.`,
      "Our brand manager will confirm the details of your request with you directly.",
      ...signOffLines(),
    ].join("\n"),
  };
}

/** Manager declined an escalated request: a polite close with no fee mentioned. */
export function composeResolveDecline(s: CreatorSlots): ComposedMessage {
  return {
    kind: "RESOLVE_DECLINE",
    subject: `${creatorTag(s.invite_id)} Re: ${s.product}`,
    text: [
      `Hi ${firstName(s.creator_name)},`,
      "",
      "Thanks for waiting while our brand manager looked at your request. Unfortunately we are not able to agree to it for this campaign, so we will leave this one here.",
      "We hope to work together another time.",
      ...signOffLines(),
    ].join("\n"),
  };
}

export interface EscalationSlots {
  invite_id: string;
  creator_name: string;
  creator_email: string;
  campaign: string;
  reason: string;
  quote: string | null;
  standard_fee: number;
  max_fee: number;
  counter_made: boolean;
  offered_fee: number | null;
  hold_note_sent: boolean;
  /** Link to the run board where the manager can approve or decline. */
  decide_url?: string | null;
}

/** Manager email, subject exactly `ESCALATION [INV-004]`. */
export function escalationSubject(inviteId: string): string {
  return `ESCALATION [${inviteId}]`;
}

export function composeEscalation(s: EscalationSlots): ComposedMessage {
  const offer = `standard fee ${formatFee(s.standard_fee)}, approved maximum ${formatFee(s.max_fee)}, ${
    s.counter_made ? `one counter made at ${formatFee(s.max_fee)}` : "no counter made"
  }${s.offered_fee != null ? `, outstanding offer ${formatFee(s.offered_fee)}` : ""}`;
  return {
    kind: "ESCALATION",
    subject: escalationSubject(s.invite_id),
    text: [
      `Creator: ${s.creator_name} (${s.creator_email}), campaign ${s.campaign}`,
      `Why you are seeing this: ${s.reason}.`,
      `Their words: ${s.quote ? `"${s.quote}"` : "(no reply text)"}`,
      `Offer so far: ${offer}`,
      `What the system did: nothing on these terms. It neither agreed nor refused${
        s.hold_note_sent ? ", sent one neutral note saying you will be in touch," : ","
      } and it will not email the creator again.`,
      s.decide_url
        ? `Next step: approve (at a fee up to ${formatFee(s.max_fee)}) or decline in the app, and the creator is emailed for you: ${s.decide_url}`
        : "Next step: reply to the creator directly.",
    ].join("\n"),
  };
}

export const SUMMARY_SUBJECT = "Creator outreach summary";

export interface SummaryLine {
  invite_id: string;
  outcome: string;
  agreed_fee: number | null;
}

/** `INV-001 | CONFIRMED | 12000` — plain integer fee for CONFIRMED, `-` otherwise. */
export function summaryLine(l: SummaryLine): string {
  return `${l.invite_id} | ${l.outcome} | ${l.outcome === "CONFIRMED" && l.agreed_fee != null ? String(Math.trunc(l.agreed_fee)) : "-"}`;
}

/** Subject exactly `Creator outreach summary`; the body is only the lines, one per invitation. */
export function composeSummary(lines: SummaryLine[]): ComposedMessage {
  const sorted = [...lines].sort((a, b) => a.invite_id.localeCompare(b.invite_id, "en", { numeric: true }));
  return { kind: "SUMMARY", subject: SUMMARY_SUBJECT, text: sorted.map(summaryLine).join("\n") };
}

function location(e: ValidationError): string {
  const parts: string[] = [];
  if (e.sheet) parts.push(e.sheet);
  if (e.row !== null) parts.push(`row ${e.row}`);
  if (e.field) parts.push(e.field);
  return parts.length ? `${parts.join(", ")}: ` : "";
}

export function composeFileError(errors: ValidationError[], filename?: string | null): ComposedMessage {
  const lines = errors.map((e, i) => `${i + 1}. ${location(e)}${e.message}`);
  const intro = filename
    ? `The upload "${filename}" was rejected and no creator was contacted.`
    : "The upload was rejected and no creator was contacted.";
  const text = [intro, "", ...lines, "", "Please fix these in the workbook and upload it again."].join("\n");
  return { kind: "FILE_ERROR", subject: FILE_ERROR_SUBJECT, text };
}
