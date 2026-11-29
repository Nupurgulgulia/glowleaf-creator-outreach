/** E3 outbox: every outgoing email is sent through here so it is always on the record. */
import type { Queryable } from "@/lib/db/client";
import { sendMail, type OutgoingMail, type SendResult } from "./sender";

export interface DeliverInput extends OutgoingMail {
  runId: string | null;
  inviteId?: string | null;
}

export async function deliver(q: Queryable, m: DeliverInput): Promise<SendResult> {
  const result = await sendMail(m);
  await q.query(
    `INSERT INTO messages (run_id, invite_id, direction, kind, from_addr, to_addr, subject, body_text, provider_message_id, status, error)
     VALUES ($1, $2, 'OUT', $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      m.runId,
      m.inviteId ?? null,
      m.kind,
      process.env.MAIL_FROM ?? "Glowleaf <outreach@glowleaf.example>",
      m.to,
      m.subject,
      m.text,
      result.provider_message_id,
      result.status,
      result.error ?? null,
    ],
  );
  return result;
}

export function replyToFor(runId: string, inviteId: string): string | undefined {
  const domain = process.env.REPLY_DOMAIN;
  if (!domain) return undefined;
  return `reply+${inviteId}.${runId.slice(0, 8)}@${domain}`;
}
