/**
 * Turns a decision into a creator email: builds the decision contract (action, allowed amounts, facts, the creator's
 * last message and key points, a summary of the thread), asks the composer for a draft inside it, and falls back to
 * the plain template. The subject always comes from the template, so it always starts with [INV-xxx].
 */
import type { Queryable } from "@/lib/db/client";
import type { Classification } from "./types";
import type { CreatorKind } from "./machine";
import { composeBody, type ComposeResult, type ComposerAction, type ComposerModel, type DecisionContract } from "@/lib/language/composer";
import {
  composeClarify,
  composeConfirm,
  composeCounter,
  composeDecline,
  composeHold,
  composeInfoAnswer,
  composeInvite,
  composeReminder,
  senderName,
  type ComposedMessage,
  type CreatorSlots,
} from "@/lib/mail/templates";

export interface DraftRow {
  run_id: string;
  invite_id: string;
  name: string;
  niche?: string | null;
  campaign: string;
  product: string;
  deliverables: string;
  post_deadline: string;
  standard_fee_snapshot: number;
  max_fee_snapshot: number;
  offered_fee: number | null;
}

export interface DraftContext {
  lastMessage?: string | null;
  classification?: Classification | null;
}

export interface Draft {
  msg: ComposedMessage;
  contract: DecisionContract;
  compose: ComposeResult;
}

const ACTION: Record<CreatorKind | "INVITE", ComposerAction> = {
  INVITE: "INVITE",
  REMINDER: "REMINDER",
  CLARIFY: "CLARIFY",
  COUNTER: "COUNTER",
  CONFIRM: "CONFIRM",
  DECLINE: "POLITE_DECLINE",
  HOLD: "HOLD",
  INFO_ANSWER: "INFO_ANSWER",
};

/** Overridable in tests and evals. `undefined` means "use the configured model, if any". */
export const draftingRuntime: { model: ComposerModel | null | undefined } = { model: undefined };

export function templateFor(r: DraftRow, kind: CreatorKind | "INVITE", fee: number, topics: string[]): ComposedMessage {
  const s: CreatorSlots = { invite_id: r.invite_id, creator_name: r.name, product: r.product, deliverables: r.deliverables, post_deadline: r.post_deadline };
  switch (kind) {
    case "INVITE":
      return composeInvite({ ...s, fee });
    case "CONFIRM":
      return composeConfirm({ ...s, fee });
    case "COUNTER":
      return composeCounter({ ...s, fee });
    case "CLARIFY":
      return composeClarify({ ...s, fee });
    case "REMINDER":
      return composeReminder({ ...s, fee });
    case "DECLINE":
      return composeDecline(s);
    case "HOLD":
      return composeHold(s);
    case "INFO_ANSWER":
      return composeInfoAnswer({ ...s, fee, topics });
  }
}

/** Which amounts this email may contain: only S, M or the agreed fee, and only the one the action is about. */
function allowedAmounts(kind: CreatorKind | "INVITE", fee: number): number[] {
  if (kind === "DECLINE" || kind === "HOLD") return [];
  return [fee];
}

async function thread(q: Queryable, runId: string, inviteId: string) {
  const rows = (
    await q.query<{ direction: string; kind: string; body_text: string | null }>(
      `SELECT direction, kind, body_text FROM messages WHERE run_id = $1 AND invite_id = $2 AND status <> 'PENDING' AND status <> 'FAILED'
        ORDER BY created_at, id`,
      [runId, inviteId],
    )
  ).rows;
  const previousBodies = rows.filter((r) => r.direction === "OUT" && r.body_text).map((r) => r.body_text!);
  const summary = rows.slice(-8).map((r) => {
    const who = r.direction === "IN" ? "Creator" : `Us (${r.kind.toLowerCase().replace(/_/g, " ")})`;
    return `${who}: ${(r.body_text ?? "").replace(/\s+/g, " ").slice(0, 220)}`;
  });
  return { previousBodies, summary };
}

export async function draftCreatorEmail(
  q: Queryable,
  r: DraftRow,
  kind: CreatorKind | "INVITE",
  fee: number,
  topics: string[] = [],
  ctx: DraftContext = {},
): Promise<Draft> {
  const base = templateFor(r, kind, fee, topics);
  const { previousBodies, summary } = await thread(q, r.run_id, r.invite_id);
  const contract = buildContract(r, kind, fee, topics, ctx, summary);
  const compose = draftingRuntime.model === undefined ? await composeBody(contract, base.text, previousBodies) : await composeBody(contract, base.text, previousBodies, draftingRuntime.model);
  return { msg: { ...base, text: compose.body }, contract, compose };
}

/** The decision contract for one creator email (pure). */
export function buildContract(
  r: DraftRow,
  kind: CreatorKind | "INVITE",
  fee: number,
  topics: string[] = [],
  ctx: DraftContext = {},
  summary: string[] = [],
): DecisionContract {
  const c = ctx.classification;
  return {
    action: ACTION[kind],
    allowed_amounts: allowedAmounts(kind, fee),
    amount: kind === "DECLINE" || kind === "HOLD" ? null : fee,
    facts: {
      creator_name: r.name,
      niche: r.niche ?? "",
      campaign: r.campaign,
      product: r.product,
      deliverables: r.deliverables,
      post_deadline: r.post_deadline,
    },
    creator_last_message: ctx.lastMessage ?? null,
    key_points: c?.key_points ?? [],
    question_topics: topics.length ? topics : c?.question_topics ?? [],
    thread_summary: summary,
    language: c?.language ?? "en",
    sender_name: senderName(),
  };
}

/** A compact record of the composition for the conversation log. */
export function composeLog(d: Draft) {
  return {
    action: d.contract.action,
    source: d.compose.source,
    model: d.compose.model,
    fallback_reason: d.compose.fallback_reason,
    attempts: d.compose.attempts.map((a) => ({ source: a.source, problems: a.problems, latency_ms: a.latency_ms, body: a.body })),
  };
}
