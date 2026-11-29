/**
 * E3 outbox: every outgoing email is sent through here so it is always on the record.
 * It also threads each conversation (Message-ID / In-Reply-To / References) and gives every logical email a
 * stable idempotency key, so a retried step never sends a second copy.
 */
import type { Queryable } from "@/lib/db/client";
import { sendMail, type OutgoingMail, type SendResult } from "./sender";
import { renderEmailHtml } from "./html";

export interface DeliverInput extends OutgoingMail {
  runId: string | null;
  inviteId?: string | null;
}

const MSGID_DOMAIN = "outreach.glowleaf";

/** Deterministic: each (run, invitation, kind, recipient) is sent at most once by design (budgets / one summary). */
export function rfcMessageId(m: Pick<DeliverInput, "runId" | "inviteId" | "kind" | "to">): string {
  const local = [m.kind.toLowerCase(), m.inviteId ?? "run", (m.runId ?? "none").slice(0, 8), m.to.toLowerCase().replace(/[^a-z0-9]/g, "")]
    .join(".")
    .slice(0, 120);
  return `<${local}@${MSGID_DOMAIN}>`;
}

/** Earlier emails in the same conversation (same run, invitation and recipient), oldest first. */
async function threadOf(q: Queryable, m: DeliverInput): Promise<string[]> {
  if (!m.runId || !m.inviteId) return [];
  const rows = (
    await q.query<{ id: string }>(
      `SELECT rfc_message_id AS id FROM messages
        WHERE run_id = $1 AND invite_id = $2 AND lower(to_addr) = lower($3) AND direction = 'OUT' AND rfc_message_id IS NOT NULL
        ORDER BY id`,
      [m.runId, m.inviteId, m.to],
    )
  ).rows;
  return rows.map((r) => r.id);
}

export async function deliver(q: Queryable, m: DeliverInput): Promise<SendResult> {
  const messageId = rfcMessageId(m);
  const thread = await threadOf(q, m);
  const headers: Record<string, string> = { ...(m.headers ?? {}), "Message-ID": messageId };
  if (thread.length) {
    headers["In-Reply-To"] = thread[thread.length - 1];
    headers["References"] = thread.join(" ");
  }
  if (m.runId) headers["X-Glowleaf-Run"] = m.runId;
  if (m.inviteId) headers["X-Glowleaf-Invite"] = m.inviteId;

  const html = m.html ?? renderEmailHtml({ kind: m.kind, subject: m.subject, text: m.text });
  const result = await sendMail({ ...m, html, headers, idempotencyKey: m.idempotencyKey ?? `${m.runId}|${messageId}` });
  await q.query(
    `INSERT INTO messages (run_id, invite_id, direction, kind, from_addr, to_addr, subject, body_text, provider_message_id,
                           status, error, rfc_message_id, in_reply_to, delivered_to)
     VALUES ($1, $2, 'OUT', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      m.runId,
      m.inviteId ?? null,
      m.kind,
      process.env.MAIL_FROM || "Glowleaf <onboarding@resend.dev>",
      m.to,
      m.subject,
      m.text,
      result.provider_message_id,
      result.status,
      result.error ?? null,
      messageId,
      thread.length ? thread[thread.length - 1] : null,
      result.delivered_to ?? m.to,
    ],
  );
  return result;
}

export function replyToFor(runId: string, inviteId: string): string | undefined {
  const domain = process.env.REPLY_DOMAIN;
  if (!domain) return undefined;
  return `reply+${inviteId}.${runId.slice(0, 8)}@${domain}`;
}
