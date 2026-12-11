/**
 * Conversation log read model and exports. The log is the run's `events` (append-only) merged with its `messages`
 * (every email sent and received), oldest first. It is kept for every past run and can be downloaded as JSON, CSV or a
 * readable text transcript, for the whole run or one invitation. Times are given in UTC and IST (UTC+05:30).
 */
import type { Db } from "@/lib/db/client";

export type LogDirection = "sent" | "received" | "system";
export type LogFormat = "json" | "csv" | "txt";
export const LOG_FORMATS: LogFormat[] = ["json", "csv", "txt"];

export interface LogEmail {
  from: string | null;
  to: string | null;
  subject: string | null;
  body: string | null;
  status: string;
  error: string | null;
  delivered_to: string | null;
}

export interface LogEntry {
  /** Position in this log, 1-based. */
  n: number;
  /** "event:<seq or id>" or "message:<id>". */
  ref: string;
  at: string;
  at_ist: string;
  invite_id: string | null;
  creator: string | null;
  direction: LogDirection;
  /** invite, reminder, counter, confirm, decline, clarify, hold, info answer, escalation, summary, reply, decision, draft, state, timer, file, error */
  kind: string;
  /** Raw event type, or EMAIL_SENT / EMAIL_RECEIVED / EMAIL_FAILED for messages. */
  type: string;
  rule: string | null;
  /** The invitation's outcome now (OPEN while it is still running). */
  outcome: string | null;
  summary: string;
  email: LogEmail | null;
  details: Record<string, unknown> | null;
}

export interface LogInvitation {
  invite_id: string;
  creator_id: string;
  creator: string;
  email: string;
  stage: string;
  outcome: string;
  agreed_fee: number | null;
  offered_fee: number | null;
  escalation_reason: string | null;
}

export interface RunLog {
  run_id: string;
  source_filename: string | null;
  status: string;
  created_at: string;
  generated_at: string;
  timezone: string;
  invite_id: string | null;
  invitations: LogInvitation[];
  entries: LogEntry[];
}

const IST_OFFSET_MS = 330 * 60_000;
const toIso = (v: unknown) => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

/** "2026-12-01 14:05:09 IST" */
export function istTime(iso: string): string {
  return new Date(new Date(iso).getTime() + IST_OFFSET_MS).toISOString().slice(0, 19).replace("T", " ") + " IST";
}
/** "2026-12-01 08:35:09 UTC" */
export function utcTime(iso: string): string {
  return new Date(iso).toISOString().slice(0, 19).replace("T", " ") + " UTC";
}

const inr = (n: unknown) => (typeof n === "number" ? `INR ${n.toLocaleString("en-IN")}` : null);
const words = (s: string) => s.replace(/_/g, " ").toLowerCase();

const MESSAGE_KIND: Record<string, string> = { POLITE_DECLINE: "decline", INFO_ANSWER: "info answer", RESOLVE_CONFIRM: "confirm", RESOLVE_DECLINE: "decline" };
const messageKind = (direction: string, kind: string) => (direction === "IN" ? "reply" : MESSAGE_KIND[kind] ?? words(kind));

function eventKind(type: string): string {
  if (type === "REPLY_CLASSIFIED" || type === "DECISION" || type === "LATE_REPLY" || type === "REPLY_IGNORED") return "decision";
  if (type === "EMAIL_COMPOSED") return "draft";
  if (type.startsWith("STATE_") || type.startsWith("CLOSED_") || type.startsWith("MANAGER_")) return "state";
  if (type === "WAIT_SCHEDULED" || type === "HARD_STOP" || type === "TIMER_IGNORED") return "timer";
  if (type === "ESCALATED") return "escalation";
  if (type === "SUMMARY_SENT") return "summary";
  if (type === "RUN_CREATED" || type === "RUN_REJECTED") return "file";
  if (type === "INVITE_SENT") return "invite";
  if (/FAILED|BLOCK|ERROR|BOUNCE/.test(type)) return "error";
  return words(type);
}

type P = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
/** "Sent", or what happened instead (log-only mode records emails without sending them). */
const sentWord = (status: string) => (status === "SENT" ? "Sent" : status === "DRY_RUN" ? "Recorded (not sent):" : status === "PENDING" ? "Sending" : `${words(status)}:`);
/** The first line of a reply, shortened, for when it has no subject. */
const snippet = (body: string) => {
  const line = body.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  return line.length > 90 ? `“${line.slice(0, 87)}…”` : `“${line}”`;
};

/** One readable line for an event. */
export function eventSummary(type: string, p: P, rule: string | null): string {
  switch (type) {
    case "RUN_CREATED":
      return `File accepted${p.filename ? ` (${str(p.filename)})` : ""}: ${str(p.invitations)} invitations for ${str(p.creators)} creators`;
    case "RUN_REJECTED":
      return `File rejected${p.filename ? ` (${str(p.filename)})` : ""}: ${str(p.errors)} errors`;
    case "INVITE_SENT":
      return `Invitation ${sentWord(str(p.status) || "SENT").toLowerCase()} at ${inr(p.fee) ?? "the standard fee"}`;
    case "REPLY_CLASSIFIED": {
      const c = (p.classification ?? {}) as P;
      const parts = [`intent ${str(c.intent) || "?"}`];
      if (typeof c.fee === "number") parts.push(`fee ${inr(c.fee)}`);
      if (Array.isArray(c.off_brief_terms) && c.off_brief_terms.length) parts.push(`asks for ${c.off_brief_terms.join(", ")}`);
      if (Array.isArray(c.question_topics) && c.question_topics.length) parts.push(`asks about ${c.question_topics.join(", ")}`);
      if (typeof c.confidence === "number") parts.push(`confidence ${c.confidence.toFixed(2)}`);
      return `Understood the reply: ${parts.join(", ")}${p.source ? ` (read by ${str(p.source)})` : ""}`;
    }
    case "DECISION":
      return `${rule ? `Rule ${rule}: ` : ""}${str(p.reason)}${p.creator_email ? ` → email: ${words(str(p.creator_email))}` : ""}`;
    case "EMAIL_COMPOSED": {
      const attempts = Array.isArray(p.attempts) ? p.attempts.length : 0;
      return p.source === "template"
        ? `${words(str(p.action))} email from the template${p.fallback_reason ? ` (${str(p.fallback_reason)})` : ""}`
        : `${words(str(p.action))} email written by ${str(p.model) || "the model"}${attempts > 1 ? ` on attempt ${attempts}` : ""}, passed validation`;
    }
    case "WAIT_SCHEDULED":
      return `${words(str(p.timer))} due ${p.due_at ? istTime(str(p.due_at)) : ""}`.trim();
    case "HARD_STOP":
      return "Hard stop reached: open invitations closed";
    case "ESCALATED":
      return `Escalated to the brand manager: ${str(p.reason)}`;
    case "SUMMARY_SENT":
      return `Summary email sent to ${Array.isArray(p.managers) ? p.managers.map((m) => (m && typeof m === "object" ? str((m as P).to) : str(m))).join(", ") : str(p.managers)}`;
    case "SEND_FAILED":
      return `Could not send the ${words(str(p.kind))} email: ${str(p.error)}`;
    case "GUARDRAIL_BLOCK":
      return `Blocked a ${words(str(p.kind))} email: ${str(p.reason)}`;
    case "LATE_REPLY":
    case "REPLY_IGNORED":
    case "TIMER_IGNORED":
      return `${type === "LATE_REPLY" ? "Late reply" : type === "TIMER_IGNORED" ? "Timer" : "Reply"} not acted on: ${str(p.reason)}`;
    default:
      if (type.startsWith("CLOSED_")) {
        const patch = (p.patch ?? {}) as P;
        const fee = inr(patch.agreed_fee);
        return `Closed as ${words(type.slice(7))}${fee ? ` at ${fee}` : ""}${p.reason ? `: ${str(p.reason)}` : ""}`;
      }
      if (type.startsWith("STATE_")) return `Now ${words(type.slice(6))}${p.reason ? `: ${str(p.reason)}` : ""}`;
      return p.reason ? `${words(type)}: ${str(p.reason)}` : words(type);
  }
}

/** The whole run's log, or one invitation's. Null when the run (or the invitation) does not exist. */
export async function getRunLog(db: Db, runId: string, inviteId: string | null = null): Promise<RunLog | null> {
  const run = (await db.query<P>(`SELECT id, status, created_at, source_filename FROM runs WHERE id = $1`, [runId])).rows[0];
  if (!run) return null;

  const invitations: LogInvitation[] = (
    await db.query<P>(
      `SELECT i.invite_id, i.creator_id, c.name, c.email, i.stage, i.outcome, i.agreed_fee, i.offered_fee, i.escalation_reason
         FROM invitations i JOIN creators c ON c.run_id = i.run_id AND c.creator_id = i.creator_id
        WHERE i.run_id = $1 ORDER BY i.invite_id`,
      [runId],
    )
  ).rows.map((r) => ({
    invite_id: str(r.invite_id),
    creator_id: str(r.creator_id),
    creator: str(r.name),
    email: str(r.email),
    stage: str(r.stage),
    outcome: (r.outcome as string) ?? "OPEN",
    agreed_fee: (r.agreed_fee as number) ?? null,
    offered_fee: (r.offered_fee as number) ?? null,
    escalation_reason: (r.escalation_reason as string) ?? null,
  }));
  if (inviteId && !invitations.some((i) => i.invite_id === inviteId)) return null;
  const byInvite = new Map(invitations.map((i) => [i.invite_id, i]));

  const filter = inviteId ? ` AND invite_id = $2` : "";
  const params = inviteId ? [runId, inviteId] : [runId];
  const events = (await db.query<P>(`SELECT id, seq, invite_id, at, type, rule, payload FROM events WHERE run_id = $1${filter} ORDER BY coalesce(seq, 0), at, id`, params)).rows;
  const messages = (
    await db.query<P>(
      `SELECT id, invite_id, direction, kind, from_addr, to_addr, subject, body_text, status, error, delivered_to, created_at
         FROM messages WHERE run_id = $1${filter} ORDER BY created_at, id`,
      params,
    )
  ).rows;

  type Draft = Omit<LogEntry, "n"> & { t: number; order: number };
  const rows: Draft[] = [];
  events.forEach((e, i) => {
    const at = toIso(e.at);
    const type = str(e.type);
    const payload = (typeof e.payload === "string" ? JSON.parse(e.payload) : e.payload ?? {}) as P;
    const inv = e.invite_id ? byInvite.get(str(e.invite_id)) : undefined;
    rows.push({
      t: new Date(at).getTime(),
      order: i,
      ref: `event:${e.seq ?? e.id}`,
      at,
      at_ist: istTime(at),
      invite_id: (e.invite_id as string) ?? null,
      creator: inv?.creator ?? null,
      direction: "system",
      kind: eventKind(type),
      type,
      rule: (e.rule as string) ?? null,
      outcome: inv?.outcome ?? null,
      summary: eventSummary(type, payload, (e.rule as string) ?? null),
      email: null,
      details: payload,
    });
  });
  messages.forEach((m, i) => {
    const at = toIso(m.created_at);
    const inbound = m.direction === "IN";
    const inv = m.invite_id ? byInvite.get(str(m.invite_id)) : undefined;
    const kind = messageKind(str(m.direction), str(m.kind));
    const failed = m.status === "FAILED";
    rows.push({
      t: new Date(at).getTime(),
      order: events.length + i,
      ref: `message:${m.id}`,
      at,
      at_ist: istTime(at),
      invite_id: (m.invite_id as string) ?? null,
      creator: inv?.creator ?? null,
      direction: inbound ? "received" : "sent",
      kind,
      type: inbound ? "EMAIL_RECEIVED" : failed ? "EMAIL_FAILED" : "EMAIL_SENT",
      rule: null,
      outcome: inv?.outcome ?? null,
      summary: inbound
        ? `Reply from ${str(m.from_addr)}: ${str(m.subject).trim() || snippet(str(m.body_text))}`
        : `${failed ? "Failed to send" : sentWord(str(m.status))} ${kind} email to ${str(m.to_addr)}: ${str(m.subject)}`,
      email: {
        from: (m.from_addr as string) ?? null,
        to: (m.to_addr as string) ?? null,
        subject: (m.subject as string) ?? null,
        body: (m.body_text as string) ?? null,
        status: str(m.status),
        error: (m.error as string) ?? null,
        delivered_to: (m.delivered_to as string) ?? null,
      },
      details: null,
    });
  });
  anchorSentEmails(rows, messages);
  // Ties: a received email comes before what the app made of it, a sent email after the step that wrote it.
  const phase = (r: Draft) => (r.direction === "received" ? 0 : r.direction === "system" ? 1 : 2);
  rows.sort((a, b) => a.t - b.t || phase(a) - phase(b) || a.order - b.order);

  return {
    run_id: str(run.id),
    source_filename: (run.source_filename as string) ?? null,
    status: str(run.status),
    created_at: toIso(run.created_at),
    generated_at: new Date().toISOString(),
    timezone: "Times are UTC (at) and India Standard Time, UTC+05:30 (at_ist).",
    invite_id: inviteId,
    invitations: inviteId ? invitations.filter((i) => i.invite_id === inviteId) : invitations,
    entries: rows.map(({ t: _t, order: _o, ...e }, i) => ({ n: i + 1, ...e })),
  };
}

type SortRow = { t: number; direction: LogDirection; invite_id: string | null; type: string; ref: string; details: Record<string, unknown> | null };
const ANCHOR_WINDOW_MS = 120_000;
const AFTER_SEND = /^(STATE_|CLOSED_|MANAGER_)|^(INVITE_SENT|ESCALATED|SUMMARY_SENT|SEND_FAILED)$/;

/**
 * Runs written before step 9 stamped emails with their transaction's start time, so a sent email could sort before
 * the reply analysis and decision that produced it. Each sent email is placed just after the EMAIL_COMPOSED entry that
 * wrote it (same invitation and kind, no newer reply in between), or else just before the state change that followed
 * it. Emails stamped with the real clock already sort correctly and are left where they are.
 */
function anchorSentEmails(rows: SortRow[], messages: P[]): void {
  const kindOf = new Map(messages.map((m) => [`message:${m.id}`, str(m.kind)]));
  const byInvite = new Map<string, SortRow[]>();
  for (const r of rows) if (r.invite_id) byInvite.set(r.invite_id, [...(byInvite.get(r.invite_id) ?? []), r]);
  for (const list of byInvite.values()) {
    list.sort((a, b) => a.t - b.t);
    const received = list.filter((r) => r.direction === "received").map((r) => r.t);
    const replyBetween = (from: number, to: number) => received.some((t) => t > from && t <= to);
    for (const m of list.filter((r) => r.direction === "sent")) {
      const kind = kindOf.get(m.ref);
      const later = list.filter((r) => r.direction === "system" && r.t >= m.t && r.t - m.t <= ANCHOR_WINDOW_MS && !replyBetween(m.t, r.t));
      const composed = later.find((r) => r.type === "EMAIL_COMPOSED" && str(r.details?.action) === kind);
      if (composed) {
        m.t = composed.t + 0.5;
        continue;
      }
      // Already after the step that wrote it: the clock order is right. (Invitations are sent in parallel, so other
      // invitations' entries can sit between the email and the state change that follows it.)
      if (list.some((r) => r.type === "EMAIL_COMPOSED" && str(r.details?.action) === kind && r.t <= m.t && !replyBetween(r.t, m.t))) continue;
      const next = later.find((r) => AFTER_SEND.test(r.type));
      if (next && next.t > m.t) m.t = next.t - 0.5;
    }
  }
}

export interface LogFilter {
  invite?: string | null;
  creator?: string | null;
  direction?: string | null;
  kind?: string | null;
  outcome?: string | null;
  q?: string | null;
}

/** Same filters as the Conversation log page. */
export function filterEntries(entries: LogEntry[], f: LogFilter): LogEntry[] {
  const q = f.q?.trim().toLowerCase();
  return entries.filter(
    (e) =>
      (!f.invite || e.invite_id === f.invite) &&
      (!f.creator || e.creator === f.creator) &&
      (!f.direction || e.direction === f.direction) &&
      (!f.kind || e.kind === f.kind) &&
      (!f.outcome || (e.outcome ?? "") === f.outcome) &&
      (!q || searchText(e).includes(q)),
  );
}

export function searchText(e: LogEntry): string {
  return [e.invite_id, e.creator, e.kind, e.type, e.rule, e.summary, e.email?.subject, e.email?.body, e.email?.from, e.email?.to, e.details ? JSON.stringify(e.details) : ""]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

// ---------- exports ----------

const CSV_COLUMNS = ["n", "time_utc", "time_ist", "invite_id", "creator", "direction", "kind", "type", "rule", "outcome", "summary", "from", "to", "subject", "body", "status", "details_json"] as const;

/** Quotes a CSV cell; a leading = + - @ is prefixed with ' so spreadsheets never run it as a formula. */
function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(log: RunLog): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const e of log.entries) {
    const row = [
      e.n,
      utcTime(e.at),
      e.at_ist,
      e.invite_id,
      e.creator,
      e.direction,
      e.kind,
      e.type,
      e.rule,
      e.outcome,
      e.summary,
      e.email?.from,
      e.email?.to,
      e.email?.subject,
      e.email?.body,
      e.email?.status,
      e.details ? JSON.stringify(e.details) : "",
    ];
    lines.push(row.map(csvCell).join(","));
  }
  // BOM so Excel opens it as UTF-8 (₹ and names in other scripts).
  return "﻿" + lines.join("\r\n") + "\r\n";
}

const indent = (text: string, pad = "    | ") => text.replace(/\r\n/g, "\n").trimEnd().split("\n").map((l) => pad + l).join("\n");

/** A readable transcript: one block per entry, emails in full, decisions with the rule and reason. */
export function toTxt(log: RunLog): string {
  const out: string[] = [];
  const scope = log.invite_id ? `Invitation ${log.invite_id}${log.invitations[0] ? ` · ${log.invitations[0].creator} <${log.invitations[0].email}>` : ""}` : `All invitations (${log.invitations.length})`;
  out.push("GLOWLEAF CREATOR OUTREACH · CONVERSATION LOG");
  out.push(`Run ${log.run_id}${log.source_filename ? ` · ${log.source_filename}` : ""} · ${log.status.toLowerCase()}`);
  out.push(scope);
  out.push(`Started ${istTime(log.created_at)} · exported ${istTime(log.generated_at)}`);
  out.push("Times are India Standard Time (UTC+05:30); UTC in brackets.");
  if (log.invitations.length) {
    out.push("");
    for (const i of log.invitations) {
      const fee = i.agreed_fee != null ? ` at ${inr(i.agreed_fee)}` : "";
      out.push(`  ${i.invite_id}  ${i.creator} <${i.email}>  ${words(i.outcome)}${fee}${i.escalation_reason ? ` (${i.escalation_reason})` : ""}`);
    }
  }
  let day = "";
  for (const e of log.entries) {
    const d = e.at_ist.slice(0, 10);
    if (d !== day) {
      day = d;
      out.push("", `==== ${d} ====`);
    }
    const who = e.invite_id ? `${e.invite_id}${e.creator ? ` ${e.creator}` : ""}` : "run";
    const label = e.direction === "sent" ? `SENT ${e.kind}` : e.direction === "received" ? "RECEIVED reply" : e.kind.toUpperCase();
    out.push("", `${e.at_ist.slice(11, 19)} IST (${utcTime(e.at).slice(11, 19)} UTC)  #${e.n}  ${who}  ${label}${e.rule ? `  [rule ${e.rule}]` : ""}`);
    if (e.email) {
      out.push(`  From: ${e.email.from ?? ""}`, `  To: ${e.email.to ?? ""}${e.email.delivered_to && e.email.delivered_to !== e.email.to ? ` (test copy to ${e.email.delivered_to})` : ""}`);
      out.push(`  Subject: ${e.email.subject ?? ""}`, `  Status: ${e.email.status}${e.email.error ? ` (${e.email.error})` : ""}`);
      if (e.email.body) out.push(indent(e.email.body));
    } else {
      out.push(`  ${e.summary}`);
      const c = e.details?.classification as P | undefined;
      if (e.type === "REPLY_CLASSIFIED" && c) {
        if (Array.isArray(c.key_points) && c.key_points.length) out.push(`  Key points: ${c.key_points.join("; ")}`);
        if (c.evidence) out.push(`  Evidence: "${str(c.evidence)}"`);
      }
      if (e.type === "EMAIL_COMPOSED" && Array.isArray(e.details?.attempts)) {
        (e.details!.attempts as P[]).forEach((a, i) => {
          const problems = Array.isArray(a.problems) && a.problems.length ? `rejected: ${a.problems.join("; ")}` : "passed";
          out.push(`  Attempt ${i + 1} (${str(a.source)}${typeof a.latency_ms === "number" ? `, ${a.latency_ms} ms` : ""}): ${problems}`);
        });
      }
    }
  }
  out.push("", `-- ${log.entries.length} entries --`, "");
  return out.join("\n");
}

export function renderLog(log: RunLog, format: LogFormat): { body: string; contentType: string; ext: string } {
  if (format === "csv") return { body: toCsv(log), contentType: "text/csv; charset=utf-8", ext: "csv" };
  if (format === "txt") return { body: toTxt(log), contentType: "text/plain; charset=utf-8", ext: "txt" };
  return { body: JSON.stringify(log, null, 2), contentType: "application/json; charset=utf-8", ext: "json" };
}

export function logFilename(log: RunLog, ext: string): string {
  const id = log.run_id.slice(0, 8);
  return `glowleaf-run-${id}${log.invite_id ? `-${log.invite_id.replace(/[^A-Za-z0-9_-]/g, "")}` : ""}-log.${ext}`;
}
