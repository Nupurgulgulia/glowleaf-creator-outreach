/**
 * E1 mail sender: sends one email through the configured provider (Gmail, Resend or log-only), with retries.
 * - log-only (MAIL_MODE=log_only, or no provider): nothing leaves the server; the outbox still records the email.
 * - Retries: up to 3 attempts with backoff on temporary failures (rate limits, 4xx SMTP replies, network errors).
 *   Permanent failures (e.g. 550 unknown address) stop at once.
 * - Recipients come only from the caller. The one exception is the optional MAIL_TEST_RECIPIENT redirect, used while
 *   Resend has no verified domain; it is refused in production unless ALLOW_TEST_RECIPIENT=true, and never used with
 *   Gmail (which can deliver to any address).
 */
import { randomUUID } from "node:crypto";
import { config } from "@/lib/config";
import type { TemplateKind } from "./templates";
import { testNoticeHtml } from "./html";
import { fromAddress, getProvider } from "./provider";

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  /** Formatted version, rendered from `text` by the outbox. Sent alongside the plain text. */
  html?: string;
  kind: TemplateKind;
  replyTo?: string;
  headers?: Record<string, string>;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  /** Stable key for this logical email; same key => sent at most once. */
  idempotencyKey?: string;
}

export interface SendResult {
  provider_message_id: string;
  status: "DRY_RUN" | "SENT" | "FAILED";
  error?: string;
  /** Where the email actually went (differs from `to` only in test-delivery mode). */
  delivered_to?: string;
  attempts?: number;
  /** Message-ID the provider actually used, when it assigns its own. */
  wire_message_id?: string;
}

export const MAX_ATTEMPTS = 3;

/** Overridable in tests so backoff doesn't slow the suite. */
export const mailRuntime = {
  fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
};

export function testRecipient(): string | null {
  const v = process.env.MAIL_TEST_RECIPIENT?.trim();
  if (!v) return null;
  if (config.mailProvider === "gmail" || config.mailProvider === "agentmail") return null;
  if (config.isProduction && !["1", "true", "yes"].includes((process.env.ALLOW_TEST_RECIPIENT ?? "").toLowerCase())) return null;
  return v;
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
  if (config.dryRun) {
    console.info(JSON.stringify({ at: new Date().toISOString(), evt: "mail.log_only", kind: mail.kind, to: mail.to, subject: mail.subject }));
    return { provider_message_id: `dry-${randomUUID()}`, status: "DRY_RUN", delivered_to: mail.to };
  }
  const provider = await getProvider();
  const copy = deliveredCopy(mail);
  const messageId = mail.messageId ?? `<${randomUUID()}@outreach.glowleaf>`;
  let lastError = "unknown error";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const r = await provider.send({
      from: fromAddress(),
      to: copy.to,
      subject: copy.subject,
      text: copy.text,
      html: copy.html,
      replyTo: mail.replyTo,
      messageId,
      inReplyTo: mail.inReplyTo,
      references: mail.references,
      headers: mail.headers,
      idempotencyKey: mail.idempotencyKey ?? `${mail.kind}|${mail.to}|${mail.subject}|${mail.text}`,
    });
    if (r.ok) return { provider_message_id: r.providerId || messageId, status: "SENT", delivered_to: copy.to, attempts: attempt, wire_message_id: r.wireMessageId };
    lastError = r.error ?? "send failed";
    if (r.retryable === false) break;
    if (attempt < MAX_ATTEMPTS) await mailRuntime.sleep(500 * 3 ** (attempt - 1)); // 0.5s, 1.5s
  }
  console.error(JSON.stringify({ at: new Date().toISOString(), evt: "mail.failed", kind: mail.kind, to: mail.to, error: lastError }));
  return { provider_message_id: `failed-${randomUUID()}`, status: "FAILED", error: lastError, delivered_to: copy.to };
}
