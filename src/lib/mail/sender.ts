/**
 * E1 mail sender. In DRY_RUN mode (the default) nothing leaves the server: the message is only
 * recorded in the outbox (`messages` table) by the caller. Step 7 adds retries and threading headers.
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

export async function sendMail(mail: OutgoingMail): Promise<SendResult> {
  if (config.dryRun || !process.env.RESEND_API_KEY) {
    console.info(`[mail:dry-run] ${mail.kind} to=${mail.to} subject="${mail.subject}"`);
    return { provider_message_id: `dry-${randomUUID()}`, status: "DRY_RUN" };
  }
  return sendViaResend(mail);
}

async function sendViaResend(mail: OutgoingMail): Promise<SendResult> {
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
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
