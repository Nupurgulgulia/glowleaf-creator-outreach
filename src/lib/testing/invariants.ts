/**
 * Invariant checker. Reads a run and its outbox exactly as the API returns them
 * (GET /api/runs/{id} and GET /api/runs/{id}/outbox) and lists every broken promise, so it can check
 * an in-process test run and a live deployment the same way.
 */

export interface RunJson {
  run_id: string;
  status: string;
  created_at: string;
  summary_sent_at: string | null;
  invitations: {
    invite_id: string;
    manager_email: string;
    creator_email: string;
    outcome: string | null;
    agreed_fee: number | null;
    standard_fee: number;
    max_fee: number;
    do_not_contact: boolean;
    resolution?: string | null;
    resolved_fee?: number | null;
    resolved_at?: string | null;
  }[];
  events: { invite_id: string | null; at: string; type: string; rule: string | null }[];
}

export interface MessageJson {
  invite_id: string | null;
  direction: string;
  kind: string;
  to: string | null;
  subject: string | null;
  body: string | null;
  time: string;
}

/** Plain-English list of what checkInvariants verifies (shown by GET /api/runs/{id}/check and on the run board). */
export const INVARIANTS = [
  "A rejected file emails no creator, only the file-problem report",
  "Every creator email is tagged [INVITE_ID] and goes to the roster address",
  "Every fee quoted is the standard fee, the max fee, or an agreed fee at or below max",
  "At most one reminder, one clarification, one counter and two info answers per invitation",
  "Nothing is sent after an invitation closes, except its one closing note and, for an escalation, the one email carrying the manager's decision",
  "Nothing at all is sent after an opt-out",
  "CONFIRMED always has a fee, and no agreed fee is above max",
  "Exactly one summary per manager, titled \"Creator outreach summary\", within 2 hours",
  "Summary lines are exactly \"INV-001 | CONFIRMED | 12000\" and match the records",
];

const CREATOR_KINDS = new Set(["INVITE", "REMINDER", "CLARIFY", "COUNTER", "CONFIRM", "DECLINE", "HOLD", "INFO_ANSWER", "RESOLVE_CONFIRM", "RESOLVE_DECLINE"]);
const RESOLVE_KIND: Record<string, string> = { APPROVED: "RESOLVE_CONFIRM", DECLINED: "RESOLVE_DECLINE" };
const BUDGETED: Record<string, number> = { INVITE: 1, REMINDER: 1, CLARIFY: 1, COUNTER: 1, INFO_ANSWER: 2 };
const CLOSING_NOTE: Record<string, string> = { CONFIRMED: "CONFIRM", DECLINED: "DECLINE", ESCALATED: "HOLD" };
const LINE = /^([^|]+) \| (CONFIRMED|DECLINED|NO_RESPONSE|ESCALATED) \| (\d+|-)$/;

const fees = (text: string) => [...text.matchAll(/(?:INR|₹|Rs\.?)\s?(\d[\d,]*)/gi)].map((m) => Number(m[1].replace(/,/g, "")));

export function checkInvariants(run: RunJson, outbox: MessageJson[]): string[] {
  const v: string[] = [];
  const out = outbox.filter((m) => m.direction === "OUT");
  const creatorMail = out.filter((m) => CREATOR_KINDS.has(m.kind));

  if (run.status === "REJECTED") {
    if (creatorMail.length) v.push(`rejected file but ${creatorMail.length} creator email(s) were sent`);
    if (out.some((m) => m.kind !== "FILE_ERROR")) v.push("rejected file sent something other than the file-problem report");
    return v;
  }

  const runStart = new Date(run.created_at).getTime();
  for (const inv of run.invitations) {
    const mine = creatorMail.filter((m) => m.invite_id === inv.invite_id);

    for (const m of mine) {
      if (!m.subject?.startsWith(`[${inv.invite_id}]`)) v.push(`${inv.invite_id}: creator subject "${m.subject}" lacks the [${inv.invite_id}] tag`);
      if (m.to?.toLowerCase() !== inv.creator_email.toLowerCase()) v.push(`${inv.invite_id}: email to ${m.to}, not the roster address`);
      const allowed = new Set([inv.standard_fee, inv.max_fee]);
      if (inv.agreed_fee != null && inv.agreed_fee <= inv.max_fee) allowed.add(inv.agreed_fee);
      if (inv.resolved_fee != null && inv.resolved_fee <= inv.max_fee) allowed.add(inv.resolved_fee);
      for (const f of fees(m.body ?? "")) {
        if (!allowed.has(f) || f > inv.max_fee) v.push(`${inv.invite_id}: ${m.kind} quotes INR ${f}, outside {S, M, agreed F <= M}`);
      }
    }

    for (const [kind, cap] of Object.entries(BUDGETED)) {
      const n = mine.filter((m) => m.kind === kind).length;
      if (n > cap) v.push(`${inv.invite_id}: ${n} ${kind} emails (max ${cap})`);
    }

    // Nothing after the close, except the one closing note that matches the outcome.
    const closed = run.events.find((e) => e.invite_id === inv.invite_id && e.type.startsWith("CLOSED_"));
    if (closed) {
      const at = new Date(closed.at).getTime();
      for (const m of mine) {
        const t = new Date(m.time).getTime();
        if (t < at) continue;
        const closingNote = m.kind === CLOSING_NOTE[inv.outcome ?? ""] && t === at;
        const decision =
          inv.outcome === "ESCALATED" && !!inv.resolution && m.kind === RESOLVE_KIND[inv.resolution] && mine.filter((x) => x.kind === m.kind).length === 1;
        const ok = !inv.do_not_contact && (closingNote || decision);
        if (!ok) v.push(`${inv.invite_id}: ${m.kind} sent after it closed as ${inv.outcome}${inv.do_not_contact ? " (opt-out)" : ""}`);
      }
    }
    if (inv.do_not_contact) {
      const optOut = run.events.find((e) => e.invite_id === inv.invite_id && e.rule === "D1");
      if (optOut && mine.some((m) => new Date(m.time).getTime() >= new Date(optOut.at).getTime())) v.push(`${inv.invite_id}: emailed after opting out`);
    }
    if (inv.outcome === "CONFIRMED" && inv.agreed_fee == null) v.push(`${inv.invite_id}: CONFIRMED without a fee`);
    if (inv.agreed_fee != null && inv.agreed_fee > inv.max_fee) v.push(`${inv.invite_id}: agreed fee above max`);
  }

  const summaries = out.filter((m) => m.kind === "SUMMARY");
  if (run.status === "COMPLETE") {
    if (run.invitations.some((i) => i.outcome === null)) v.push("run COMPLETE with open invitations");
    const managers = [...new Set(run.invitations.map((i) => i.manager_email))];
    for (const mgr of managers) {
      const forMgr = summaries.filter((s) => s.to === mgr);
      if (forMgr.length !== 1) {
        v.push(`${forMgr.length} summaries to ${mgr} (expected exactly 1)`);
        continue;
      }
      const s = forMgr[0];
      if (s.subject !== "Creator outreach summary") v.push(`summary subject is "${s.subject}"`);
      if (new Date(s.time).getTime() - runStart > 2 * 3600 * 1000) v.push(`summary to ${mgr} sent more than 2 hours after upload`);
      const lines = (s.body ?? "").split("\n");
      const expected = run.invitations.filter((i) => i.manager_email === mgr);
      if (lines.length !== expected.length) v.push(`summary to ${mgr} has ${lines.length} lines for ${expected.length} invitations`);
      for (const line of lines) {
        const m = line.match(LINE);
        if (!m) {
          v.push(`summary line "${line}" is not in the form "INV-001 | CONFIRMED | 12000"`);
          continue;
        }
        const inv = expected.find((i) => i.invite_id === m[1]);
        if (!inv) v.push(`summary line for unknown invitation ${m[1]}`);
        else {
          if (inv.outcome !== m[2]) v.push(`summary says ${m[1]} ${m[2]}, record says ${inv.outcome}`);
          const want = inv.outcome === "CONFIRMED" ? String(inv.agreed_fee) : "-";
          if (m[3] !== want) v.push(`summary fee for ${m[1]} is ${m[3]}, expected ${want}`);
        }
      }
    }
  } else if (summaries.length) {
    v.push(`summary sent while the run is ${run.status}`);
  }
  return v;
}
