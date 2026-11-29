/**
 * E1 mail sender.
 * - DRY_RUN (the default) or no RESEND_API_KEY: nothing leaves the server; the caller records the message in the outbox.
 * - MAIL_TEST_RECIPIENT set: every email is actually delivered to that one inbox (Resend without a verified domain can
 *   only deliver to the account owner). The delivered copy says who it was really for; the outbox keeps the real recipient.
 * - Retries: up to 3 attempts with backoff on 429, 5xx and network errors. Every send carries an Idempotency-Key, so a
 *   retry (or a re-run of the same step) can never produce a second copy at Resend.
 */
import { createHash, randomUUID } from "node:crypto";
import { config } from "@/lib/config";
import type { TemplateKind } from "./templates";
import { testNoticeHtml } from "./html";

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  /** Formatted version, rendered from `text` by the outbox. Sent alongside the plain text. */
  html?: string;
  kind: TemplateKind;
  replyTo?: string;
  headers?: Record<string, string>;
  /** Stable key for this logical email; same key => Resend sends it at most once (24h). */
  idempotencyKey?: string;
}

export interface SendResult {
  provider_message_id: string;
  status: "DRY_RUN" | "SENT" | "FAILED";
  error?: string;
  /** Where the email actually went (differs from `to` in test-delivery mode). */
  delivered_to?: string;
  attempts?: number;
}

export const MAX_ATTEMPTS = 3;

/** Overridable in tests so backoff doesn't slow the suite. */
export const mailRuntime = {
  fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
};

export function testRecipient(): string | null {
  const v = process.env.MAIL_TEST_RECIPIENT?.trim();
  return v ? v : null;
}

/** The copy that actually goes out. In test-delivery mode it is readdressed and labelled with the real recipient. */
export function deliveredCopy(mail: OutgoingMail): { to: string; subject: string; text: string; html?: string } {
  const redirect = testRecipient();
  if (!redirect || redirect.toLowerCase() === mail.to.toLowerCase()) return { to: mail.to, subject: mail.subject, text: mail.text, html: mail.html };
  const note =
    `[Test delivery: this email was addressed to ${mail.to}. ` +
    (mail.replyTo ? `Reply to it and the app will treat your reply as coming from ${mail.to}.]` : `It was sent to you because no sending domain is verified yet.]`);
  const html = mail.html?.replace("<!--NOTICE-->", testNoticeHtml(mail.to, Boolean(mail.replyTo)));
  return { to: redirect, subject: `${mail.subject} (for ${mail.to})`, text: `${note}\n\n${mail.text}`, html };
}

export async function sendMail(mail: OutgoingMail): Promise<SendResult> {
  if (config.dryRun || !process.env.RESEND_API_KEY) {
    console.info(`[mail:dry-run] ${mail.kind} to=${mail.to} subject="${mail.subject}"`);
    return { provider_message_id: `dry-${randomUUID()}`, status: "DRY_RUN", delivered_to: mail.to };
  }
  return sendViaResend(mail);
}

const retryable = (status: number) => status === 429 || status === 409 || status >= 500;

async function sendViaResend(mail: OutgoingMail): Promise<SendResult> {
  const copy = deliveredCopy(mail);
  const key = createHash("sha256")
    .update(mail.idempotencyKey ?? `${mail.kind}|${mail.to}|${mail.subject}|${mail.text}`)
    .digest("hex")
    .slice(0, 64);
  const payload = JSON.stringify({
    from: process.env.MAIL_FROM || "Glowleaf <onboarding@resend.dev>",
    to: [copy.to],
    subject: copy.subject,
    text: copy.text,
    ...(copy.html ? { html: copy.html } : {}),
    reply_to: mail.replyTo,
    headers: mail.headers,
  });

  let lastError = "unknown error";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let wait = 500 * 3 ** (attempt - 1); // 0.5s, 1.5s
    try {
      const res = await mailRuntime.fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
          "User-Agent": "glowleaf-outreach/1.0",
          "Idempotency-Key": key,
        },
        body: payload,
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
      if (res.ok && body.id) return { provider_message_id: body.id, status: "SENT", delivered_to: copy.to, attempts: attempt };
      lastError = `${body.name ? body.name + ": " : ""}${body.message ?? `HTTP ${res.status}`}`;
      // A 409 for "same key, different payload" will never succeed; only the concurrent-request 409 is worth retrying.
      if (!retryable(res.status) || (res.status === 409 && body.name !== "concurrent_idempotent_requests")) break;
      const retryAfter = Number(res.headers.get("retry-after"));
      if (retryAfter > 0) wait = Math.min(retryAfter * 1000, 5000);
    } catch (e) {
      lastError = (e as Error).message;
    }
    if (attempt < MAX_ATTEMPTS) await mailRuntime.sleep(wait);
  }
  console.error(`[mail] ${mail.kind} to=${mail.to} failed: ${lastError}`);
  return { provider_message_id: `failed-${randomUUID()}`, status: "FAILED", error: lastError, delivered_to: copy.to };
}
