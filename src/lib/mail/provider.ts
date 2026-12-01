/**
 * Mail provider interface: everything that touches a real mailbox goes through `send` and `fetchNew`.
 * - agentmail: one AgentMail inbox over its REST API (send, read unread replies, label them processed).
 * - gmail:  one dedicated Gmail account. SMTP (nodemailer, app password) to send, IMAP (imapflow) to read replies.
 * - resend: Resend API to send (replies arrive through the /api/inbound/email webhook instead of polling).
 * - log:    nothing leaves the server; the outbox still records every email.
 * Recipients always come from the caller (the uploaded workbook); no provider has a default or fixed recipient.
 */
import { config } from "@/lib/config";

export interface OutboundEmail {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  /** RFC Message-ID we chose, e.g. "<invite.inv-001.ab12cd34@outreach.glowleaf>". */
  messageId: string;
  inReplyTo?: string;
  references?: string[];
  headers?: Record<string, string>;
  idempotencyKey: string;
}

export interface ProviderResult {
  ok: boolean;
  providerId: string;
  error?: string;
  /** False for permanent failures (e.g. the address does not exist), so we stop retrying. */
  retryable?: boolean;
  /** The Message-ID actually used on the wire, when the provider assigns its own (AgentMail). Recorded for threading. */
  wireMessageId?: string;
}

export interface InboundEmail {
  /** Provider handle used to mark the message processed (IMAP UID). */
  uid: string;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  from: string;
  fromName: string | null;
  to: string[];
  subject: string;
  text: string;
  html: string | null;
  headers: Record<string, string>;
  raw: string;
  date: string | null;
}

export interface MailProvider {
  name: "agentmail" | "gmail" | "resend" | "log";
  send(m: OutboundEmail): Promise<ProviderResult>;
  /** Unprocessed inbound mail, oldest first. Providers without an inbox return []. */
  fetchNew(limit?: number): Promise<InboundEmail[]>;
  markProcessed(uids: string[]): Promise<void>;
}

/** Overridable in tests (and by the chaos checks). */
export const providerOverride: { current: MailProvider | null } = { current: null };

export async function getProvider(): Promise<MailProvider> {
  if (providerOverride.current) return providerOverride.current;
  switch (config.mailProvider) {
    case "agentmail":
      return (await import("./providers/agentmail")).agentmailProvider();
    case "gmail":
      return (await import("./providers/gmail")).gmailProvider();
    case "resend":
      return (await import("./providers/resend")).resendProvider();
    default:
      return logProvider;
  }
}

export const logProvider: MailProvider = {
  name: "log",
  async send(m) {
    console.info(JSON.stringify({ at: new Date().toISOString(), evt: "mail.log_only", to: m.to, subject: m.subject, message_id: m.messageId }));
    return { ok: true, providerId: `log-${m.idempotencyKey.slice(0, 24)}` };
  },
  async fetchNew() {
    return [];
  },
  async markProcessed() {},
};

/** The "From" header: SENDER_NAME plus the sending account. */
export function fromAddress(): string {
  const name = config.senderName.replace(/"/g, "");
  if (config.mailProvider === "agentmail" && process.env.AGENTMAIL_INBOX) return `"${name}" <${process.env.AGENTMAIL_INBOX.trim()}>`;
  if (config.mailProvider === "gmail" && process.env.GMAIL_USER) return `"${name}" <${process.env.GMAIL_USER}>`;
  return process.env.MAIL_FROM || `${name} <onboarding@resend.dev>`;
}
