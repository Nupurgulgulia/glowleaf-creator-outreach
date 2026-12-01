"use client";

import Link from "next/link";
import { EmailPreview } from "./EmailPreview";
import { Downloads, fmtTime, useRunLog } from "./ConversationLog";
import type { LogEntry } from "@/lib/runs/log";

type P = Record<string, unknown>;
const inr = (n: unknown) => (typeof n === "number" ? `₹${n.toLocaleString("en-IN")}` : null);
const kindCode = (kind: string) => ({ decline: "POLITE_DECLINE", "info answer": "INFO_ANSWER" } as Record<string, string>)[kind] ?? kind.toUpperCase().replace(/ /g, "_");

/** Groups the log into emails, each followed by the system entries (what the app understood and did) up to the next email. */
function group(entries: LogEntry[]) {
  const out: { email: LogEntry | null; notes: LogEntry[] }[] = [];
  for (const e of entries) {
    if (e.email) out.push({ email: e, notes: [] });
    else if (out.length) out[out.length - 1].notes.push(e);
    else out.push({ email: null, notes: [e] });
  }
  return out;
}

function Understood({ e }: { e: LogEntry }) {
  const c = (e.details?.classification ?? {}) as P;
  const keyPoints = Array.isArray(c.key_points) ? (c.key_points as string[]) : [];
  const asks = [...(Array.isArray(c.off_brief_terms) ? (c.off_brief_terms as string[]) : []), ...(Array.isArray(c.question_topics) ? (c.question_topics as string[]) : [])];
  return (
    <div className="note-line">
      <span className="note-label">Understood</span>
      <span>
        <strong>{String(c.intent ?? "?").replace(/_/g, " ").toLowerCase()}</strong>
        {inr(c.fee) && <> · asks {inr(c.fee)}</>}
        {asks.length > 0 && <> · about {asks.join(", ")}</>}
        {typeof c.confidence === "number" && <span className="muted"> · confidence {(c.confidence as number).toFixed(2)}</span>}
        {e.details?.source ? <span className="muted"> · read by {String(e.details.source)}</span> : null}
        {keyPoints.length > 0 && <div className="small muted">Key points: {keyPoints.join("; ")}</div>}
        {c.evidence ? <div className="small muted">Evidence: “{String(c.evidence)}”</div> : null}
      </span>
    </div>
  );
}

function Drafted({ e }: { e: LogEntry }) {
  const attempts = Array.isArray(e.details?.attempts) ? (e.details!.attempts as P[]) : [];
  return (
    <div className="note-line">
      <span className="note-label">Wrote</span>
      <span>
        {e.summary}
        {attempts.some((a) => Array.isArray(a.problems) && (a.problems as string[]).length > 0) && (
          <ul className="small muted note-attempts">
            {attempts.map((a, i) => (
              <li key={i}>
                Attempt {i + 1}: {Array.isArray(a.problems) && (a.problems as string[]).length ? `rejected (${(a.problems as string[]).join("; ")})` : "passed"}
                {typeof a.latency_ms === "number" ? ` · ${a.latency_ms} ms` : ""}
              </li>
            ))}
          </ul>
        )}
      </span>
    </div>
  );
}

function Note({ e }: { e: LogEntry }) {
  if (e.type === "REPLY_CLASSIFIED") return <Understood e={e} />;
  if (e.type === "EMAIL_COMPOSED") return <Drafted e={e} />;
  const label = e.type === "DECISION" ? "Decided" : e.kind === "error" ? "Problem" : e.kind === "timer" ? "Timer" : e.kind === "state" ? "Status" : e.kind === "escalation" ? "Escalated" : "Note";
  return (
    <div className={`note-line ${e.kind === "error" ? "note-error" : ""}`}>
      <span className="note-label">{label}</span>
      <span>
        {e.summary}
        {e.rule && <span className="rule">{e.rule}</span>}
      </span>
    </div>
  );
}

export function ThreadView({ runId, inviteId }: { runId: string; inviteId: string }) {
  const { log, error } = useRunLog(runId, inviteId);
  if (error && !log) return <p className="alert alert-bad">{error}</p>;
  if (!log) return <p className="muted">Loading the conversation…</p>;
  const inv = log.invitations[0];
  const groups = group(log.entries);

  return (
    <>
      <section className="panel">
        <div className="row-between">
          <div>
            <div className="small" style={{ display: "flex", gap: 12 }}>
              <Link href={`/runs/${runId}?invite=${encodeURIComponent(inviteId)}`}>← Run board</Link>
              <Link href={`/runs/${runId}/log`}>Conversation log</Link>
            </div>
            <h1 className="run-title">
              {inviteId} · {inv?.creator}
            </h1>
            <div className="muted small">
              {inv?.email} · {log.entries.filter((e) => e.email).length} emails · times in IST
              {log.status === "RUNNING" && <span className="live-dot"> live</span>}
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            {inv && (
              <span className={`pill pill-lg pill-${inv.outcome.toLowerCase()}`}>
                {inv.outcome === "OPEN" ? inv.stage.replace(/_/g, " ") : inv.outcome.replace(/_/g, " ")}
                {inv.agreed_fee != null ? ` · ${inr(inv.agreed_fee)}` : ""}
              </span>
            )}
            <Downloads base={`/api/runs/${runId}/invitations/${encodeURIComponent(inviteId)}/log`} label="Download this conversation" />
          </div>
        </div>
        {inv?.escalation_reason && <p className="alert alert-warn small">{inv.escalation_reason}</p>}
      </section>

      <section className="panel chat">
        {groups.length === 0 && <p className="muted small">No activity yet.</p>}
        {groups.map((g, i) => (
          <div key={g.email?.ref ?? `start-${i}`} className="chat-group">
            {g.email && (
              <div className={`chat-msg ${g.email.direction === "received" ? "chat-in" : "chat-out"} ${g.email.email?.status === "FAILED" ? "chat-failed" : ""}`}>
                <div className="tiny muted">
                  {g.email.direction === "received" ? `${inv?.creator ?? "Creator"} · ${g.email.email?.from}` : `Glowleaf → ${g.email.email?.to}`} · {g.email.kind} ·{" "}
                  <time dateTime={g.email.at} title={g.email.at}>
                    {g.email.at_ist.slice(0, 10)} {fmtTime(g.email)}
                  </time>
                  {g.email.email?.status && g.email.email.status !== "SENT" && g.email.email.status !== "RECEIVED" && <> · {g.email.email.status.toLowerCase()}</>}
                  {g.email.email?.error && <> ({g.email.email.error})</>}
                </div>
                <div className="bubble-subject">{g.email.email?.subject}</div>
                {g.email.direction === "sent" ? (
                  <EmailPreview kind={kindCode(g.email.kind)} subject={g.email.email?.subject ?? ""} body={g.email.email?.body ?? ""} />
                ) : (
                  <pre className="bubble-body">{g.email.email?.body}</pre>
                )}
              </div>
            )}
            {g.notes.length > 0 && (
              <div className="chat-notes">
                {g.notes.map((n) => (
                  <Note key={n.ref} e={n} />
                ))}
              </div>
            )}
          </div>
        ))}
      </section>
    </>
  );
}
