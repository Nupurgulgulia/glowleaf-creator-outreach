/**
 * D3 message composer. Fixed templates with named slots only. No model-written sentence is ever sent.
 * Creator templates (INVITE, REMINDER, CLARIFY, COUNTER, CONFIRM, DECLINE, HOLD) arrive in step 3/4.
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
  const text = [
    intro,
    "",
    ...lines,
    "",
    "Please fix these in the workbook and upload it again.",
  ].join("\n");
  return { kind: "FILE_ERROR", subject: FILE_ERROR_SUBJECT, text };
}
