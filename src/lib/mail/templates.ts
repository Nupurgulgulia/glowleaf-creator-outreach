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
      "Glowleaf",
    ].join("\n"),
  };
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
