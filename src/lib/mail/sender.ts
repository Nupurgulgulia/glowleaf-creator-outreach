/**
 * E1 mail sender. In DRY_RUN mode (the default) nothing leaves the server: the message is logged and
 * kept in an in-memory outbox. From step 3 the outbox is the `messages` table; step 7 adds retries,
 * threading headers and the inbound webhook.
 */
import { randomUUID } from "node:crypto";
import { config } from "@/lib/config";
import type { TemplateKind } from "./templates";

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  kind: TemplateKind;
  replyTo?: string;
  headers?: Record<string, string>;
}

export interface SendResult {
  provider_message_id: string;
  status: "DRY_RUN" | "SENT" | "FAILED";
  error?: string;
}

export interface OutboxEntry extends OutgoingMail, SendResult {
  at: string;
}

const memoryOutbox: OutboxEntry[] = [];

export function getMemoryOutbox(): readonly OutboxEntry[] {
  return memoryOutbox;
}

export function clearMemoryOutbox(): void {
  memoryOutbox.length = 0;
}

export async function sendMail(mail: OutgoingMail): Promise<SendResult> {
  let result: SendResult;
  if (config.dryRun || !process.env.RESEND_API_KEY) {
    result = { provider_message_id: `dry-${randomUUID()}`, status: "DRY_RUN" };
    console.info(`[mail:dry-run] ${mail.kind} to=${mail.to} subject="${mail.subject}"`);
  } else {
    result = await sendViaResend(mail);
  }
  memoryOutbox.push({ ...mail, ...result, at: new Date().toISOString() });
  return result;
}

async function sendViaResend(mail: OutgoingMail): Promise<SendResult> {
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.MAIL_FROM ?? "Glowleaf <onboarding@resend.dev>",
        to: [mail.to],
        subject: mail.subject,
        text: mail.text,
        reply_to: mail.replyTo,
        headers: mail.headers,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !body.id) {
      return { provider_message_id: `failed-${randomUUID()}`, status: "FAILED", error: body.message ?? `HTTP ${res.status}` };
    }
    return { provider_message_id: body.id, status: "SENT" };
  } catch (e) {
    return { provider_message_id: `failed-${randomUUID()}`, status: "FAILED", error: (e as Error).message };
  }
}
