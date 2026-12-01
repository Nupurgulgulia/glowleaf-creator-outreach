"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ReplySimulator } from "./ReplySimulator";
import { DecisionPanel } from "./DecisionPanel";
import { EmailPreview } from "./EmailPreview";
import { Rubric } from "./Rubric";
import { OUTCOME_ORDER, RUBRIC } from "@/lib/rubric";
import { OUTCOME_SERIES, SegmentedBar, fmtInr } from "./charts";

interface Invitation {
  invite_id: string;
  creator_id: string;
  creator_name: string;
  creator_email: string;
  product: string;
  deliverables: string;
  post_deadline: string;
  manager_email: string;
  stage: string;
  outcome: string | null;
  agreed_fee: number | null;
  offered_fee: number | null;
  standard_fee: number;
  max_fee: number;
  reminder_count: number;
  clarification_count: number;
  counter_count: number;
  do_not_contact: boolean;
  escalation_reason: string | null;
  resolution: string | null;
  resolved_fee: number | null;
  resolved_at: string | null;
  resolution_note: string | null;
}

interface EventRow {
  id: number;
  invite_id: string | null;
  at: string;
  type: string;
  rule: string | null;
  payload: Record<string, unknown>;
}

interface RunView {
  run_id: string;
  status: string;
  created_at: string;
  deadline_at: string | null;
  hard_stop_at: string | null;
  summary_sent_at: string | null;
  source_filename: string | null;
  errors: { code: string; sheet: string | null; row: number | null; field: string | null; message: string }[] | null;
  counts: Record<string, number>;
  invitations: Invitation[];
  events: EventRow[];
}

interface Message {
  id: number;
  invite_id: string | null;
  direction: "IN" | "OUT";
  kind: string;
  to: string;
  from: string;
  subject: string;
  body: string;
  status: string;
  error?: string | null;
  delivered_to?: string | null;
  time: string;
}

interface CheckResult {
  ok: boolean;
  violations: string[];
  checked: string[];
}

const POLL_MS = 3000;
const inr = (n: number | null) => (n == null ? "-" : `₹${n.toLocaleString("en-IN")}`);
const time = (s: string) => new Date(s).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

interface Why {
  rule: string | null;
  reason: string;
}

/** The closing event of each invitation: which rule closed it and why, in plain words. */
function closingReasons(events: EventRow[]): Map<string, Why> {
  const m = new Map<string, Why>();
  for (const e of events) {
    if (!e.invite_id || !e.type.startsWith("CLOSED_")) continue;
    const reason = typeof e.payload?.reason === "string" ? e.payload.reason : e.type.replace("CLOSED_", "").toLowerCase();
    m.set(e.invite_id, { rule: e.rule, reason });
  }
  return m;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function statusOf(i: Invitation): string {
  return i.outcome ?? i.stage;
}

function Countdown({ to }: { to: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!to) return <>-</>;
  const ms = new Date(to).getTime() - now;
  if (ms <= 0) return <>passed</>;
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return (
    <>
      {m}m {s.toString().padStart(2, "0")}s
    </>
  );
}

export function RunBoard({ runId }: { runId: string }) {
  const [run, setRun] = useState<RunView | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"board" | "why" | "outbox" | "audit">("board");
  const [selected, setSelected] = useState<string | null>(() =>
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("invite"),
  );
  const [check, setCheck] = useState<CheckResult | null>(null);
  const polls = useRef(0);

  const load = useCallback(async () => {
    try {
      const [r, o] = await Promise.all([fetch(`/api/runs/${runId}`), fetch(`/api/runs/${runId}/outbox`)]);
      const rb = await r.json();
      if (!r.ok) {
        setError(rb.message ?? `HTTP ${r.status}`);
        return;
      }
      setRun(rb);
      setError(null);
      if (o.ok) setMessages((await o.json()).messages ?? []);
      // The invariant check is heavier, so refresh it every few polls (and always once the run is finished).
      if (polls.current++ % 4 === 0 || rb.status !== "RUNNING") {
        const c = await fetch(`/api/runs/${runId}/check`);
        if (c.ok) setCheck(await c.json());
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [runId]);

  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const sel = useMemo(() => run?.invitations.find((i) => i.invite_id === selected) ?? null, [run, selected]);
  const why = useMemo(() => closingReasons(run?.events ?? []), [run]);

  if (error && !run) {
    return (
      <div className="panel">
        <p className="alert alert-bad">{error}</p>
        <Link href="/">Back to upload</Link>
      </div>
    );
  }
  if (!run) return <p className="muted">Loading run...</p>;

  if (run.status === "REJECTED") {
    return (
      <>
        <BoardHeader run={run} />
        <CheckBanner check={check} />
        <div className="alert alert-bad">
          <strong>This upload was rejected. No creator was contacted.</strong>
          <table className="table">
            <tbody>
              {(run.errors ?? []).map((e, i) => (
                <tr key={i}>
                  <td>
                    <code>{e.code}</code>
                  </td>
                  <td className="nowrap">{[e.sheet, e.row !== null ? `row ${e.row}` : null, e.field].filter(Boolean).join(" · ") || "file"}</td>
                  <td>{e.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <MessageList messages={messages} />
      </>
    );
  }

  return (
    <>
      <BoardHeader run={run} />
      <CheckBanner check={check} />
      <PendingDecisions
        invitations={run.invitations}
        onPick={(id) => {
          setTab("board");
          setSelected(id);
        }}
      />

      <div className="tabs">
        {(["board", "why", "outbox", "audit"] as const).map((t) => (
          <button key={t} className={`tab ${tab === t ? "tab-on" : ""}`} onClick={() => setTab(t)}>
            {t === "board"
              ? `Invitations (${run.invitations.length})`
              : t === "why"
                ? "Why each outcome"
                : t === "outbox"
                  ? `Emails (${messages.length})`
                  : `Audit log (${run.events.length})`}
          </button>
        ))}
      </div>

      {tab === "board" && (
        <div className="board">
          <div className="cards">
            {run.invitations.map((i) => (
              <button
                key={i.invite_id}
                className={`inv-card ${selected === i.invite_id ? "inv-card-on" : ""}`}
                style={{ ["--card-mark" as string]: `var(--o-${(i.outcome ?? "open").toLowerCase()})` }}
                onClick={() => setSelected(i.invite_id)}
              >
                <div className="row-between">
                  <strong>{i.invite_id}</strong>
                  <span className={`pill pill-${statusOf(i).toLowerCase()}`}>{statusOf(i).replace(/_/g, " ")}</span>
                </div>
                <div className="inv-name">{i.creator_name}</div>
                <div className="muted small">{i.product}</div>
                <div className="fee-row small">
                  <span>Std {inr(i.standard_fee)}</span>
                  <span>Max {inr(i.max_fee)}</span>
                  <span>{i.agreed_fee != null ? <strong>Agreed {inr(i.agreed_fee)}</strong> : `Offered ${inr(i.offered_fee)}`}</span>
                </div>
                {i.outcome === "ESCALATED" && (
                  <div className="small">
                    {i.resolution ? (
                      <span className={i.resolution === "APPROVED" ? "c-ok" : "c-bad"}>
                        {i.resolution === "APPROVED" ? `Manager approved at ${inr(i.resolved_fee)}` : "Manager declined"}
                      </span>
                    ) : (
                      <span className="needs">Needs your decision</span>
                    )}
                  </div>
                )}
                <div className="counters small muted">
                  reminder {i.reminder_count}/1 · clarify {i.clarification_count}/1 · counter {i.counter_count}/1
                  {i.do_not_contact && <span className="dnc"> · do not contact</span>}
                </div>
                {why.get(i.invite_id) && (
                  <div className="why small">
                    <span className="rule">{why.get(i.invite_id)!.rule}</span> {capital(why.get(i.invite_id)!.reason)}
                  </div>
                )}
              </button>
            ))}
          </div>

          <aside className="detail">
            {sel ? (
              <>
                <InvitationDetail runId={run.run_id} inv={sel} events={run.events.filter((e) => e.invite_id === sel.invite_id)} messages={messages.filter((m) => m.invite_id === sel.invite_id)}>
                  <DecisionPanel runId={run.run_id} inv={sel} onDone={load} />
                </InvitationDetail>
                <ReplySimulator runId={run.run_id} inviteId={sel.invite_id} from={sel.creator_email} closed={sel.outcome !== null} onSent={load} />
              </>
            ) : (
              <p className="muted small">Select an invitation to see its email thread and timeline.</p>
            )}
          </aside>
        </div>
      )}

      {tab === "why" && <WhyPanel invitations={run.invitations} why={why} />}
      {tab === "outbox" && <MessageList messages={messages} />}
      {tab === "audit" && (
        <>
          <p className="small">
            <Link href={`/runs/${run.run_id}/log`}>Open the Conversation log</Link> to filter, search and download the full log (emails included).
          </p>
          <AuditLog events={run.events} />
        </>
      )}
    </>
  );
}

function WhyPanel({ invitations, why }: { invitations: Invitation[]; why: Map<string, Why> }) {
  const open = invitations.filter((i) => !i.outcome);
  return (
    <>
      <section className="panel">
        <h2>Why each creator ended where they did</h2>
        {OUTCOME_ORDER.map((o) => {
          const list = invitations.filter((i) => i.outcome === o);
          return (
            <div key={o} className="why-group">
              <h3>
                <span className={`pill pill-${o.toLowerCase()}`}>{o.replace("_", " ")}</span> {list.length}
                <span className="muted small"> · {RUBRIC[o].summary}</span>
              </h3>
              {list.length === 0 ? (
                <p className="muted small">None.</p>
              ) : (
                <table className="table why-table">
                  <colgroup>
                    <col style={{ width: "90px" }} />
                    <col style={{ width: "160px" }} />
                    <col style={{ width: "90px" }} />
                    <col style={{ width: "60px" }} />
                    <col />
                  </colgroup>
                  <tbody>
                    {list.map((i) => (
                      <tr key={i.invite_id}>
                        <td className="nowrap">
                          <strong>{i.invite_id}</strong>
                        </td>
                        <td>{i.creator_name}</td>
                        <td className="nowrap">{i.agreed_fee != null ? inr(i.agreed_fee) : "-"}</td>
                        <td className="nowrap">
                          <span className="rule">{why.get(i.invite_id)?.rule ?? "-"}</span>
                        </td>
                        <td>
                          {capital(why.get(i.invite_id)?.reason ?? i.escalation_reason ?? "")}
                          {i.outcome === "ESCALATED" && (
                            <div className="small">
                              {i.resolution ? (
                                <span className={i.resolution === "APPROVED" ? "c-ok" : "c-bad"}>
                                  {i.resolution === "APPROVED" ? `Manager approved at ${inr(i.resolved_fee)}` : "Manager declined"}
                                </span>
                              ) : (
                                <span className="needs">Needs your decision</span>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          );
        })}
        {open.length > 0 && (
          <p className="muted small">
            Still open: {open.map((i) => `${i.invite_id} (${i.stage.replace(/_/g, " ").toLowerCase()})`).join(", ")}
          </p>
        )}
      </section>
      <Rubric />
    </>
  );
}

function PendingDecisions({ invitations, onPick }: { invitations: Invitation[]; onPick: (id: string) => void }) {
  const pending = invitations.filter((i) => i.outcome === "ESCALATED" && !i.resolution);
  if (!pending.length) return null;
  return (
    <div className="attention">
      <div>
        <strong>
          {pending.length} escalation{pending.length === 1 ? "" : "s"} need{pending.length === 1 ? "s" : ""} your decision
        </strong>
        <div className="small muted">Approve at a fee up to the max, or decline. The app emails the creator for you.</div>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {pending.map((i) => (
          <button key={i.invite_id} className="chip" onClick={() => onPick(i.invite_id)}>
            {i.invite_id} · {i.creator_name}
          </button>
        ))}
      </div>
    </div>
  );
}

function CheckBanner({ check }: { check: CheckResult | null }) {
  if (!check) return null;
  return (
    <details className={`safety ${check.ok ? "safety-ok" : "safety-bad"}`}>
      <summary>
        {check.ok
          ? `All ${check.checked.length} safety checks hold for this run`
          : `${check.violations.length} safety check failure${check.violations.length === 1 ? "" : "s"}`}
      </summary>
      {check.violations.length > 0 && (
        <ul className="small">
          {check.violations.map((v) => (
            <li key={v}>{v}</li>
          ))}
        </ul>
      )}
      <ul className="small muted">
        {check.checked.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </details>
  );
}

function BoardHeader({ run }: { run: RunView }) {
  const total = run.invitations.length;
  const closed = total - (run.counts.OPEN ?? 0);
  const agreed = run.invitations.reduce((a, i) => a + (i.outcome === "CONFIRMED" ? i.agreed_fee ?? 0 : 0), 0);
  const parts = OUTCOME_SERIES.map((s) => ({ ...s, value: run.counts[s.key] ?? 0 })).filter((p) => p.key !== "OPEN" || p.value > 0);
  return (
    <section className="panel">
      <div className="row-between">
        <div>
          <Link href="/runs" className="small">
            ← Dashboard
          </Link>
          <h1 className="run-title">{run.source_filename ?? "Campaign run"}</h1>
          <div className="muted small">
            Run {run.run_id.slice(0, 8)} · started {new Date(run.created_at).toLocaleString("en-IN")}
          </div>
        </div>
        <div className="head-actions">
          <Link href={`/runs/${run.run_id}/log`} className="btn btn-ghost btn-sm">
            Conversation log
          </Link>
          <span className={`pill pill-lg pill-${run.status.toLowerCase()}`}>{run.status.replace(/_/g, " ")}</span>
        </div>
      </div>
      {run.status !== "REJECTED" && (
        <>
          <div className="progress-meta small">
            <span>
              <strong>{closed}</strong> of {total} invitations closed
            </span>
            <span className="muted">
              {run.status === "RUNNING" ? (
                <>
                  hard stop in <Countdown to={run.hard_stop_at} />
                </>
              ) : (
                "all closed"
              )}
              {" · "}summary {run.summary_sent_at ? `sent ${time(run.summary_sent_at)}` : "pending"}
            </span>
          </div>
          <div style={{ marginTop: 8 }}>
            <SegmentedBar parts={parts} tall />
          </div>
          <div className="stats">
            <div className="stat">
              <div className="stat-n">{total}</div>
              <div className="stat-l">invitations</div>
            </div>
            {parts.map((p) => (
              <div key={p.key} className="stat">
                <div className="stat-n">{p.value}</div>
                <div className="stat-l">
                  <span className="stat-key" style={{ background: p.color }} />
                  {p.label.toLowerCase()}
                </div>
              </div>
            ))}
            <div className="stat">
              <div className="stat-n">{fmtInr(agreed)}</div>
              <div className="stat-l">agreed fees</div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function InvitationDetail({ runId, inv, events, messages, children }: { runId: string; inv: Invitation; events: EventRow[]; messages: Message[]; children?: React.ReactNode }) {
  return (
    <div>
      <h3>
        {inv.invite_id} · {inv.creator_name}
      </h3>
      <div className="muted small">
        {inv.creator_email} · {inv.deliverables} · post by {inv.post_deadline}
      </div>
      {inv.escalation_reason && <p className="alert alert-warn small">{inv.escalation_reason}</p>}
      {children}

      <h4 className="row-between">
        <span>Email thread</span>
        <Link href={`/runs/${runId}/invitations/${encodeURIComponent(inv.invite_id)}`} className="small">
          Open thread with annotations →
        </Link>
      </h4>
      {messages.length === 0 && <p className="muted small">No emails yet.</p>}
      {messages.map((m) => (
        <div key={m.id} className={`bubble ${m.direction === "IN" ? "bubble-in" : "bubble-out"}`}>
          <div className="small muted">
            {m.direction === "IN" ? `From ${m.from}` : `To ${m.to}`} · {m.kind} · {time(m.time)}
          </div>
          <div className="bubble-subject">{m.subject}</div>
          {m.direction === "OUT" ? <EmailPreview kind={m.kind} subject={m.subject} body={m.body} /> : <pre className="bubble-body">{m.body}</pre>}
        </div>
      ))}

      <h4>Timeline</h4>
      <ol className="timeline">
        {events.map((e) => (
          <li key={e.id}>
            <span className="muted small">{time(e.at)}</span> <strong>{e.type.replace(/_/g, " ")}</strong>
            {e.rule && <span className="rule">{e.rule}</span>}
            {typeof e.payload?.reason === "string" && <div className="small muted">{e.payload.reason}</div>}
          </li>
        ))}
      </ol>
    </div>
  );
}

function MessageList({ messages }: { messages: Message[] }) {
  const [open, setOpen] = useState<number | null>(null);
  if (messages.length === 0) return <p className="muted small">No emails yet.</p>;
  const shown = messages.find((m) => m.id === open) ?? null;
  return (
    <div className="mail-split">
      <div className="panel mail-list">
        <table className="table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Email</th>
              <th>To / from</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {messages.map((m) => (
              <Fragment key={m.id}>
              <tr
                className={`mail-row ${open === m.id ? "mail-row-on" : ""}`}
                tabIndex={0}
                onClick={() => setOpen(m.id)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setOpen(m.id)}
              >
                <td className="nowrap">{time(m.time)}</td>
                <td>
                  <div className="mail-subject">{m.subject}</div>
                  <div className="tiny muted">
                    {m.direction === "IN" ? "Reply received" : m.kind.replace(/_/g, " ").toLowerCase()}
                    {m.invite_id ? ` · ${m.invite_id}` : ""}
                  </div>
                </td>
                <td>
                  {m.direction === "IN" ? m.from : m.to}
                  {m.delivered_to && m.direction === "OUT" && m.delivered_to.toLowerCase() !== (m.to ?? "").toLowerCase() && (
                    <div className="muted tiny">test copy to {m.delivered_to}</div>
                  )}
                </td>
                <td>
                  <span className={`pill pill-${m.status.toLowerCase()}`}>{m.status.replace(/_/g, " ")}</span>
                  {m.error && <div className="tiny muted">{m.error}</div>}
                </td>
              </tr>
              {open === m.id && (
                <tr className="mail-inline">
                  <td colSpan={4}>
                    {m.direction === "OUT" ? <EmailPreview kind={m.kind} subject={m.subject} body={m.body} /> : <pre className="bubble-body">{m.body}</pre>}
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <aside className="panel mail-view">
        {shown ? (
          <>
            <div className="small muted">
              {shown.direction === "IN" ? `From ${shown.from}` : `To ${shown.to}`} · {time(shown.time)}
            </div>
            <div className="bubble-subject" style={{ fontSize: 15 }}>{shown.subject}</div>
            {shown.direction === "OUT" ? <EmailPreview kind={shown.kind} subject={shown.subject} body={shown.body} /> : <pre className="bubble-body">{shown.body}</pre>}
          </>
        ) : (
          <p className="muted small">Select an email to see it the way the recipient does.</p>
        )}
      </aside>
    </div>
  );
}

function AuditLog({ events }: { events: EventRow[] }) {
  return (
    <div className="panel">
      <table className="table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Invite</th>
            <th>Event</th>
            <th>Rule</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id}>
              <td className="nowrap">{time(e.at)}</td>
              <td>{e.invite_id ?? "run"}</td>
              <td>{e.type}</td>
              <td>{e.rule ?? ""}</td>
              <td>
                <code className="small">{JSON.stringify(e.payload)}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
