/**
 * One creator reply, end to end: find the invitation -> clean -> classify -> state machine -> answer.
 * Shared by POST /api/replies (simulator, test scripts) and the inbound email webhook (step 7).
 */
import type { Db } from "@/lib/db/client";
import { cleanReply } from "@/lib/language/cleaner";
import { classifyReply } from "@/lib/language/classify";
import type { ModelCall } from "@/lib/language/claude";
import { processEvent, type EventResult } from "@/lib/core/executor";
import { advanceRun } from "@/lib/runs/advance";

export interface ReplyInput {
  run_id?: string | null;
  invite_id?: string | null;
  from?: string | null;
  /** Recipient address(es) of the reply, e.g. reply+INV-001.ab12cd34@<id>.resend.app (inbound email). */
  to?: string | string[] | null;
  subject?: string | null;
  body: string;
  message_id?: string | null;
  headers?: Record<string, string> | null;
  /** Raw email as received, stored for the conversation log. */
  raw?: string | null;
}

export type ReplyOutcome =
  | { status: "NOT_FOUND"; message: string }
  | { status: "DUPLICATE"; run_id: string; invite_id: string }
  | {
      status: "ACCEPTED" | "CLOSED";
      run_id: string;
      invite_id: string;
      cleaned_text: string;
      classification: unknown;
      classifier: string;
      notes: string[];
      result: EventResult;
    };

interface Match {
  run_id: string;
  invite_id: string;
  product: string;
  deliverables: string;
  offered_fee: number | null;
  counter_count: number;
  outcome: string | null;
}

/** Pulls "INV-001" out of "Re: [INV-001] Collaboration invite" or a reply+INV-001.ab12cd34@domain address. */
export function inviteTagFrom(text: string | null | undefined): string | null {
  if (!text) return null;
  const plus = text.match(/reply\+([A-Za-z0-9_-]+?)(?:\.[0-9a-f]{8})?@/i);
  if (plus) return plus[1];
  const tag = text.match(/\[([A-Za-z0-9][A-Za-z0-9_-]{0,40})\]/);
  return tag ? tag[1] : null;
}

/** Reads invite id and run prefix from a reply+INV-001.ab12cd34@domain address. */
export function replyAddressTag(to: string | string[] | null | undefined): { inviteId: string; runPrefix: string | null } | null {
  for (const addr of [to ?? []].flat()) {
    // reply+INV-001.ab12cd34@domain (Resend) or glowleaf+INV-001.ab12cd34@gmail.com (Gmail plus-addressing).
    const m = addr.match(/[A-Za-z0-9._-]+\+((?:INV|[A-Za-z])[A-Za-z0-9_-]*?)(?:\.([0-9a-f]{8}))?@/i);
    if (m) return { inviteId: m[1], runPrefix: m[2]?.toLowerCase() ?? null };
  }
  return null;
}

function addressOf(from: string | null | undefined): string | null {
  if (!from) return null;
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim().toLowerCase();
}

export async function findInvitation(db: Db, input: ReplyInput): Promise<Match | null> {
  const addr = replyAddressTag(input.to);
  const inviteId = input.invite_id?.trim() || addr?.inviteId || inviteTagFrom(input.subject) || null;
  const from = addressOf(input.from);
  const select = `SELECT i.run_id, i.invite_id, i.product, i.deliverables, i.offered_fee, i.counter_count, i.outcome
                    FROM invitations i
                    JOIN creators c ON c.run_id = i.run_id AND c.creator_id = i.creator_id
                    JOIN runs r ON r.id = i.run_id`;

  if (input.run_id && inviteId) {
    return (await db.query<Match>(`${select} WHERE i.run_id = $1 AND i.invite_id = $2`, [input.run_id, inviteId])).rows[0] ?? null;
  }
  if (addr?.runPrefix && inviteId === addr.inviteId) {
    // The reply address names the exact run, so the sender address doesn't matter (in test-delivery mode
    // the reply comes from the tester's inbox, not the creator's).
    const exact = (
      await db.query<Match>(`${select} WHERE i.run_id LIKE $1 AND i.invite_id = $2 ORDER BY r.created_at DESC LIMIT 1`, [addr.runPrefix + "%", inviteId])
    ).rows[0];
    if (exact) return exact;
  }
  if (inviteId) {
    // Invite ids repeat across uploads (every template starts at INV-001): prefer the sender's own,
    // still-open invitation in the most recent run.
    return (
      await db.query<Match>(
        `${select} WHERE i.invite_id = $1
          ORDER BY (lower(c.email) = $2) DESC, (i.outcome IS NULL) DESC, r.created_at DESC LIMIT 1`,
        [inviteId, from ?? ""],
      )
    ).rows[0] ?? null;
  }
  if (from) {
    return (
      await db.query<Match>(`${select} WHERE lower(c.email) = $1 ORDER BY (i.outcome IS NULL) DESC, r.created_at DESC LIMIT 1`, [from])
    ).rows[0] ?? null;
  }
  return null;
}

export async function handleReply(db: Db, input: ReplyInput, model?: ModelCall | null): Promise<ReplyOutcome> {
  const match = await findInvitation(db, input);
  if (!match) {
    return { status: "NOT_FOUND", message: "No invitation matches this reply (checked invite_id, the subject tag and the sender address)." };
  }

  const cleaned = cleanReply({ body: input.body, headers: input.headers, subject: input.subject });
  const classified = await classifyReply(
    cleaned.text,
    {
      invite_id: match.invite_id,
      product: match.product,
      deliverables: match.deliverables,
      outstanding_offer: match.offered_fee,
      counter_made: match.counter_count > 0,
    },
    { isAuto: cleaned.isAuto, model },
  );

  const result = await processEvent(
    db,
    match.run_id,
    match.invite_id,
    {
      type: "REPLY",
      classification: classified.classification,
      text: cleaned.text,
      meta: { classifier: classified.source, notes: classified.notes, auto_reason: cleaned.autoReason, amounts: classified.amounts.candidates },
    },
    { from: input.from ?? null, subject: input.subject ?? null, body: input.body, message_id: input.message_id ?? null, raw: input.raw ?? null },
  );
  if (result.duplicate) return { status: "DUPLICATE", run_id: match.run_id, invite_id: match.invite_id };

  await advanceRun(db, match.run_id);
  return {
    status: result.rule === "D14" ? "CLOSED" : "ACCEPTED",
    run_id: match.run_id,
    invite_id: match.invite_id,
    cleaned_text: cleaned.text,
    classification: classified.classification,
    classifier: classified.source,
    notes: classified.notes,
    result,
  };
}
