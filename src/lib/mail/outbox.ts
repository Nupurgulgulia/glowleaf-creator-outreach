/**
 * E3 outbox: every outgoing email goes through here so it is always on the record, and never sent twice.
 *
 * Idempotent send: the messages row is written FIRST with a unique key (run, invitation, kind, recipient, sequence)
 * in state PENDING, then the email is sent, then the row is marked SENT / FAILED / DRY_RUN. If the same logical email
 * is attempted again (an overlapping tick, a retried request), the unique key finds the existing row and an email
 * that already went out is not sent again.
 *
 * Threading: every email gets our own Message-ID; replies carry In-Reply-To (the last message in the conversation,
 * including the creator's own reply) and References (the whole conversation), so it stays one thread in the inbox.
 */
import type { Queryable } from "@/lib/db/client";
import { config } from "@/lib/config";
import { sendMail, type OutgoingMail, type SendResult } from "./sender";
import { renderEmailHtml } from "./html";
import { fromAddress } from "./provider";
import { loadGmailAddress } from "./identity";

export interface DeliverInput extends OutgoingMail {
  runId: string | null;
  inviteId?: string | null;
  /** 0 for the first email of this kind to this recipient; 1, 2... for repeats (e.g. a second info answer). */
  sequence?: number;
}

const MSGID_DOMAIN = "outreach.glowleaf";

/** Deterministic per (run, invitation, kind, recipient, sequence). */
export function rfcMessageId(m: Pick<DeliverInput, "runId" | "inviteId" | "kind" | "to" | "sequence">): string {
  const parts = [m.kind.toLowerCase(), m.inviteId ?? "run", (m.runId ?? "none").slice(0, 8), m.to.toLowerCase().replace(/[^a-z0-9]/g, "")];
  if (m.sequence) parts.push(`s${m.sequence}`);
  return `<${parts.join(".").slice(0, 120)}@${MSGID_DOMAIN}>`;
}

/** Message-IDs of the conversation so far (both directions), oldest first. */
async function threadOf(q: Queryable, m: DeliverInput): Promise<string[]> {
  if (!m.runId || !m.inviteId) return [];
  const rows = (
    await q.query<{ id: string }>(
      `SELECT rfc_message_id AS id FROM messages
        WHERE run_id = $1 AND invite_id = $2 AND rfc_message_id IS NOT NULL
          AND ((direction = 'OUT' AND lower(to_addr) = lower($3)) OR direction = 'IN')
          AND status <> 'PENDING'
        ORDER BY created_at, id`,
      [m.runId, m.inviteId, m.to],
    )
  ).rows;
  return rows.map((r) => r.id);
}

interface Existing {
  id: number;
  status: string;
  provider_message_id: string | null;
  error: string | null;
  delivered_to: string | null;
}

export async function deliver(q: Queryable, m: DeliverInput): Promise<SendResult> {
  const sequence = m.sequence ?? 0;
  const messageId = rfcMessageId({ ...m, sequence });
  if (config.mailProvider === "gmail") await loadGmailAddress(); // so the recorded From is the connected account
  const thread = await threadOf(q, m);
  const headers: Record<string, string> = { ...(m.headers ?? {}) };
  if (m.runId) headers["X-Glowleaf-Run"] = m.runId;
  if (m.inviteId) headers["X-Glowleaf-Invite"] = m.inviteId;
  const inReplyTo = thread.length ? thread[thread.length - 1] : undefined;
  const html = m.html ?? renderEmailHtml({ kind: m.kind, subject: m.subject, text: m.text });

  // 1. Claim the send: PENDING row with the unique key. An existing row means this email was already attempted.
  const claim = await q.query<{ id: number }>(
    `INSERT INTO messages (run_id, invite_id, direction, kind, sequence, from_addr, to_addr, subject, body_text, provider_message_id,
                           status, rfc_message_id, in_reply_to)
     VALUES ($1, $2, 'OUT', $3, $4, $5, $6, $7, $8, $9, 'PENDING', $10, $11)
     ON CONFLICT DO NOTHING RETURNING id`,
    [m.runId, m.inviteId ?? null, m.kind, sequence, fromAddress(), m.to, m.subject, m.text, `pending-${messageId}`, messageId, inReplyTo ?? null],
  );
  let rowId = claim.rows[0]?.id;
  if (rowId === undefined) {
    const prev = (
      await q.query<Existing>(
        `SELECT id, status, provider_message_id, error, delivered_to FROM messages WHERE rfc_message_id = $1 OR provider_message_id = $2 LIMIT 1`,
        [messageId, `pending-${messageId}`],
      )
    ).rows[0];
    if (prev && (prev.status === "SENT" || prev.status === "DRY_RUN")) {
      return { provider_message_id: prev.provider_message_id ?? messageId, status: prev.status as "SENT" | "DRY_RUN", delivered_to: prev.delivered_to ?? m.to, attempts: 0 };
    }
    if (!prev) throw new Error(`outbox: could not claim or find ${messageId}`);
    rowId = prev.id;
    await q.query(`UPDATE messages SET status = 'PENDING', error = NULL WHERE id = $1`, [rowId]);
  }

  // 2. Send.
  const result = await sendMail({
    ...m,
    html,
    headers,
    messageId,
    inReplyTo,
    references: thread.length ? thread : undefined,
    idempotencyKey: m.idempotencyKey ?? `${m.runId}|${messageId}`,
  });

  // 3. Record the outcome.
  await q.query(
    `UPDATE messages SET status = $2, provider_message_id = $3, error = $4, delivered_to = $5, attempts = $6 WHERE id = $1`,
    [rowId, result.status, result.provider_message_id, result.error ?? null, result.delivered_to ?? m.to, result.attempts ?? 0],
  );
  // Providers that assign their own Message-ID: keep the real one, so replies thread to this email.
  if (result.wire_message_id && result.wire_message_id !== messageId) {
    await q.query(`UPDATE messages SET rfc_message_id = $2 WHERE id = $1`, [rowId, result.wire_message_id]).catch(() => undefined);
  }
  return result;
}

/**
 * Reply-To for a creator email. Gmail: plus-addressing on the sending account (glowleaf+INV-001.ab12cd34@gmail.com
 * still lands in the same inbox and names the exact invitation). Resend: reply+...@REPLY_DOMAIN.
 */
export async function replyToFor(runId: string, inviteId: string): Promise<string | undefined> {
  const tag = `${inviteId}.${runId.slice(0, 8)}`;
  const gmail = config.mailProvider === "gmail" ? await loadGmailAddress() : null;
  if (gmail?.includes("@")) {
    const [local, domain] = gmail.split("@");
    return `${local.split("+")[0]}+${tag}@${domain}`;
  }
  const domain = process.env.REPLY_DOMAIN;
  if (!domain) return undefined;
  return `reply+${tag}@${domain}`;
}
