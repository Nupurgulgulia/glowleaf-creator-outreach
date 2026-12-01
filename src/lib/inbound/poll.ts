/**
 * Inbox poller (runs inside every /api/tick). Fetches unseen mail from the provider, matches each message to an
 * invitation, and feeds it into the same reply pipeline as POST /api/replies.
 *
 * Matching, in order:
 *   1. In-Reply-To / References equal to a Message-ID we sent to that creator (the thread itself).
 *   2. The plus-addressed Reply-To we set (glowleaf+INV-001.ab12cd34@...), which names the exact run and invitation.
 *   3. [INV-xxx] in the subject AND the sender equal to that invitation's creator email.
 * Anything else is logged as INBOUND_UNMATCHED and left alone. Bounces escalate the invitation they belong to.
 * Duplicates are dropped by Message-ID; processed mail is marked \Seen so it is read once.
 */
import type { Db } from "@/lib/db/client";
import { logEvent } from "@/lib/audit";
import { htmlToText } from "@/lib/language/cleaner";
import { processEvent } from "@/lib/core/executor";
import { getProvider, type InboundEmail } from "@/lib/mail/provider";
import { describeMailError } from "@/lib/mail/providers/gmail";
import { handleReply, inviteTagFrom, replyAddressTag } from "@/lib/replies/handle";
import { advanceRun } from "@/lib/runs/advance";

export interface PollResult {
  fetched: number;
  handled: number;
  duplicates: number;
  unmatched: number;
  bounces: number;
  errors: number;
}

const OUR_ID = /<[^<>\s]+@outreach\.glowleaf>/gi;

export function isBounce(m: Pick<InboundEmail, "from" | "subject" | "headers">): boolean {
  if (/mailer-daemon|postmaster/i.test(m.from)) return true;
  const ct = m.headers["content-type"] ?? "";
  if (/multipart\/report/i.test(ct) && /delivery-status/i.test(ct)) return true;
  return /^(delivery status notification|undeliverable|undelivered mail|mail delivery (failed|subsystem)|returned mail|failure notice|address not found)/i.test(m.subject.trim());
}

/** A short human reason from a bounce: the SMTP diagnostic if present, else the first meaningful line. */
export function bounceReason(text: string): string {
  const diag = text.match(/Diagnostic-Code:\s*(?:smtp;\s*)?(.+)/i)?.[1] ?? text.match(/(55\d[ -][^\n]{5,200})/)?.[1];
  if (diag) return diag.trim().slice(0, 300);
  const line = text
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 20 && !/^(from|to|subject|date):/i.test(l));
  return (line ?? "the message could not be delivered").slice(0, 300);
}

interface Owner {
  run_id: string;
  invite_id: string;
  creator_email: string;
}

async function ownerOfMessageIds(db: Db, ids: string[]): Promise<Owner | null> {
  if (!ids.length) return null;
  return (
    (
      await db.query<Owner>(
        `SELECT m.run_id, m.invite_id, c.email AS creator_email
           FROM messages m
           JOIN invitations i ON i.run_id = m.run_id AND i.invite_id = m.invite_id
           JOIN creators c ON c.run_id = i.run_id AND c.creator_id = i.creator_id
          WHERE m.direction = 'OUT' AND m.rfc_message_id = ANY($1) AND lower(m.to_addr) = lower(c.email)
          ORDER BY m.created_at DESC LIMIT 1`,
        [ids],
      )
    ).rows[0] ?? null
  );
}

async function matchInvitation(db: Db, m: InboundEmail): Promise<{ run_id: string; invite_id: string; via: string } | null> {
  const thread = await ownerOfMessageIds(db, [m.inReplyTo, ...m.references].filter((x): x is string => !!x));
  if (thread) return { run_id: thread.run_id, invite_id: thread.invite_id, via: "thread" };

  const plus = replyAddressTag(m.to);
  if (plus?.runPrefix) {
    const row = (await db.query<{ run_id: string }>(`SELECT run_id FROM invitations WHERE run_id LIKE $1 AND invite_id = $2 ORDER BY run_id LIMIT 1`, [plus.runPrefix + "%", plus.inviteId])).rows[0];
    if (row) return { run_id: row.run_id, invite_id: plus.inviteId, via: "reply-address" };
  }

  const tag = inviteTagFrom(m.subject);
  if (tag && m.from) {
    const row = (
      await db.query<{ run_id: string }>(
        `SELECT i.run_id FROM invitations i
           JOIN creators c ON c.run_id = i.run_id AND c.creator_id = i.creator_id
           JOIN runs r ON r.id = i.run_id
          WHERE i.invite_id = $1 AND lower(c.email) = lower($2)
          ORDER BY (i.outcome IS NULL) DESC, r.created_at DESC LIMIT 1`,
        [tag, m.from],
      )
    ).rows[0];
    if (row) return { run_id: row.run_id, invite_id: tag, via: "subject-and-sender" };
  }
  return null;
}

async function alreadySeen(db: Db, messageId: string | null): Promise<boolean> {
  if (!messageId) return false;
  return (await db.query(`SELECT 1 FROM messages WHERE direction = 'IN' AND (rfc_message_id = $1 OR provider_message_id = $1) LIMIT 1`, [messageId])).rows.length > 0;
}

export async function pollInbox(db: Db, limit = 25): Promise<PollResult> {
  const r: PollResult = { fetched: 0, handled: 0, duplicates: 0, unmatched: 0, bounces: 0, errors: 0 };
  const provider = await getProvider();
  let mail: InboundEmail[];
  try {
    mail = await provider.fetchNew(limit);
  } catch (e) {
    r.errors++;
    await db.tx((q) => logEvent(q, null, null, "INBOX_POLL_FAILED", { provider: provider.name, error: describeMailError(e) }));
    return r;
  }
  r.fetched = mail.length;
  const done: string[] = [];

  for (const m of mail) {
    try {
      if (await alreadySeen(db, m.messageId)) {
        r.duplicates++;
        done.push(m.uid);
        continue;
      }
      const body = m.text?.trim() ? m.text : m.html ? htmlToText(m.html) : "";

      if (isBounce(m)) {
        const ids = [...new Set([...(m.raw.match(OUR_ID) ?? []), ...(body.match(OUR_ID) ?? [])])];
        const owner = await ownerOfMessageIds(db, ids);
        r.bounces++;
        if (owner) {
          const reason = `email to ${owner.creator_email} bounced: ${bounceReason(body || m.raw)}`;
          await processEvent(db, owner.run_id, owner.invite_id, { type: "DELIVERY_FAILED", error: reason }, {
            from: m.from,
            subject: m.subject,
            body,
            raw: m.raw,
            message_id: m.messageId,
            kind: "BOUNCE",
          });
          await advanceRun(db, owner.run_id);
        } else {
          await db.tx((q) => logEvent(q, null, null, "BOUNCE_UNMATCHED", { from: m.from, subject: m.subject, message_id: m.messageId }));
        }
        done.push(m.uid);
        continue;
      }

      const match = await matchInvitation(db, m);
      if (!match) {
        r.unmatched++;
        await db.tx((q) =>
          // Who and what only: the body of mail that matched no invitation is not kept.
          logEvent(q, null, null, "INBOUND_UNMATCHED", { from: m.from, subject: m.subject, message_id: m.messageId }),
        );
        done.push(m.uid);
        continue;
      }

      await handleReply(db, {
        run_id: match.run_id,
        invite_id: match.invite_id,
        from: m.from,
        to: m.to,
        subject: m.subject,
        body,
        message_id: m.messageId,
        headers: m.headers,
        raw: m.raw,
      });
      r.handled++;
      done.push(m.uid);
    } catch (e) {
      // Left unseen so the next tick retries it; the Message-ID dedupe makes the retry safe.
      r.errors++;
      console.error(JSON.stringify({ log: "glowleaf.inbound_error", message_id: m.messageId, error: (e as Error).message }));
    }
  }

  if (done.length) {
    await provider.markProcessed(done).catch(async (e) => {
      await db.tx((q) => logEvent(q, null, null, "INBOX_MARK_FAILED", { error: (e as Error).message, count: done.length }));
    });
  }
  return r;
}
