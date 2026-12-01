/**
 * Resend provider (send only). Replies reach the app through the signed /api/inbound/email webhook, so fetchNew is
 * empty. Every send carries an Idempotency-Key so Resend sends one logical email at most once within 24 hours.
 */
import { createHash } from "node:crypto";
import { mailRuntime } from "../sender";
import type { MailProvider, OutboundEmail, ProviderResult } from "../provider";

const retryableStatus = (s: number) => s === 429 || s === 409 || s >= 500;

export function resendProvider(): MailProvider {
  return {
    name: "resend",
    async send(m: OutboundEmail): Promise<ProviderResult> {
      const headers: Record<string, string> = { ...(m.headers ?? {}), "Message-ID": m.messageId };
      if (m.inReplyTo) headers["In-Reply-To"] = m.inReplyTo;
      if (m.references?.length) headers["References"] = m.references.join(" ");
      try {
        const res = await mailRuntime.fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            "Content-Type": "application/json",
            "User-Agent": "glowleaf-outreach/1.0",
            "Idempotency-Key": createHash("sha256").update(m.idempotencyKey).digest("hex").slice(0, 64),
          },
          body: JSON.stringify({ from: m.from, to: [m.to], subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}), reply_to: m.replyTo, headers }),
        });
        const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
        if (res.ok && body.id) return { ok: true, providerId: body.id };
        const retryable = retryableStatus(res.status) && !(res.status === 409 && body.name !== "concurrent_idempotent_requests");
        return { ok: false, providerId: "", error: `${body.name ? body.name + ": " : ""}${body.message ?? `HTTP ${res.status}`}`, retryable };
      } catch (e) {
        return { ok: false, providerId: "", error: (e as Error).message, retryable: true };
      }
    },
    async fetchNew() {
      return [];
    },
    async markProcessed() {},
  };
}
