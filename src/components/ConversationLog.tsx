"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { EmailPreview } from "./EmailPreview";
import { filterEntries, type LogEntry, type RunLog } from "@/lib/runs/log";

const KINDS = ["invite", "reminder", "counter", "confirm", "decline", "clarify", "hold", "info answer", "escalation", "summary", "reply", "decision", "draft", "state", "timer", "file", "error"];
const OUTCOMES = ["OPEN", "CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"];

/** Loads a run's (or one invitation's) log and refreshes it every 5 seconds while the run is still going. */
export function useRunLog(runId: string, inviteId: string | null) {
  const [log, setLog] = useState<RunLog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url = inviteId ? `/api/runs/${runId}/invitations/${encodeURIComponent(inviteId)}/log?format=json` : `/api/runs/${runId}/log?format=json`;

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        // The run endpoint also checks the inbox for new replies (throttled), so the log picks them up.
        const [res] = await Promise.all([fetch(url, { cache: "no-store" }), fetch(`/api/runs/${runId}`, { cache: "no-store" }).catch(() => null)]);
        const body = await res.json();
        if (!alive) return;
        if (!res.ok) {
          setError(body.message ?? "Could not load the log.");
          return;
        }
        setError(null);
        setLog(body as RunLog);
        if (body.status === "RUNNING" || body.status === "VALIDATING") timer = setTimeout(load, 5000);
      } catch {
        if (alive) {
          setError("Could not reach the server. Retrying…");
          timer = setTimeout(load, 8000);
        }
      }
    };
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [url, runId]);

  return { log, error };
}

export const fmtTime = (e: { at: string; at_ist: string }) => e.at_ist.slice(11, 19);
const utcTitle = (at: string) => `${at.slice(0, 19).replace("T", " ")} UTC`;

export function Downloads({ base, label = "Download" }: { base: string; label?: string }) {
  return (
    <div className="downloads" role="group" aria-label={label}>
      <span className="tiny muted">{label}</span>
      {(["txt", "csv", "json"] as const).map((f) => (
        <a key={f} className="chip" href={`${base}?format=${f}${f === "json" ? "&download=1" : ""}`} download>
          {f === "txt" ? "Transcript .txt" : f.toUpperCase()}
        </a>
      ))}
    </div>
  );
}

const DIR_LABEL: Record<string, string> = { sent: "Sent", received: "Received", system: "System" };

function EntryDetails({ e }: { e: LogEntry }) {
  if (e.email) {
    return (
      <div className="log-detail">
        <div className="tiny muted">
          From {e.email.from} · To {e.email.to}
          {e.email.delivered_to && e.email.delivered_to !== e.email.to ? ` · test copy to ${e.email.delivered_to}` : ""} · {e.email.status.toLowerCase()}
          {e.email.error ? ` (${e.email.error})` : ""}
        </div>
        {e.direction === "sent" ? (
          <EmailPreview kind={kindCode(e.kind)}subject={e.email.subject ?? ""} body={e.email.body ?? ""} />
        ) : (
          <pre className="bubble-body">{e.email.body}</pre>
        )}
      </div>
    );
  }
  return (
    <div className="log-detail">
      <pre className="log-json">{JSON.stringify(e.details, null, 2)}</pre>
    </div>
  );
}

/** Back from the log's readable kind to the message kind the email renderer expects. */
function kindCode(kind: string): string {
  return ({ decline: "POLITE_DECLINE", "info answer": "INFO_ANSWER" } as Record<string, string>)[kind] ?? kind.toUpperCase().replace(/ /g, "_");
}

export function ConversationLog({ runId }: { runId: string }) {
  const { log, error } = useRunLog(runId, null);
  const [invite, setInvite] = useState("");
  const [creator, setCreator] = useState("");
  const [direction, setDirection] = useState("");
  const [kind, setKind] = useState("");
  const [outcome, setOutcome] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());

  const shown = useMemo(() => (log ? filterEntries(log.entries, { invite, creator, direction, kind, outcome, q }) : []), [log, invite, creator, direction, kind, outcome, q]);
  const kindsPresent = useMemo(() => KINDS.filter((k) => log?.entries.some((e) => e.kind === k)), [log]);
  const creators = useMemo(() => [...new Set(log?.invitations.map((i) => i.creator) ?? [])].sort(), [log]);
  const filtered = Boolean(invite || creator || direction || kind || outcome || q);

  if (error && !log) return <p className="alert alert-bad">{error}</p>;
  if (!log) return <p className="muted">Loading the conversation log…</p>;

  const toggle = (ref: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(ref)) n.delete(ref);
      else n.add(ref);
      return n;
    });

  let day = "";
  return (
    <>
      <section className="panel">
        <div className="row-between">
          <div>
            <Link href={`/runs/${runId}`} className="small">
              ← Run board
            </Link>
            <h1 className="run-title">Conversation log</h1>
            <div className="muted small">
              {log.source_filename ?? "Campaign run"} · run {log.run_id.slice(0, 8)} · {log.entries.length} entries · times in IST
              {log.status === "RUNNING" && <span className="live-dot"> live</span>}
            </div>
          </div>
          <Downloads base={`/api/runs/${runId}/log`} label="Download whole run" />
        </div>

        <div className="log-filters">
          <input className="select log-search" type="search" placeholder="Search emails, reasons, rules…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the log" />
          <select className="select" value={invite} onChange={(e) => setInvite(e.target.value)} aria-label="Invitation">
            <option value="">All invitations</option>
            {log.invitations.map((i) => (
              <option key={i.invite_id} value={i.invite_id}>
                {i.invite_id}
              </option>
            ))}
          </select>
          <select className="select" value={creator} onChange={(e) => setCreator(e.target.value)} aria-label="Creator">
            <option value="">All creators</option>
            {creators.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <div className="seg" role="group" aria-label="Direction">
            {["", "sent", "received", "system"].map((d) => (
              <button key={d || "all"} aria-pressed={direction === d} onClick={() => setDirection(d)}>
                {d ? DIR_LABEL[d] : "All"}
              </button>
            ))}
          </div>
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind">
            <option value="">All kinds</option>
            {kindsPresent.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <select className="select" value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Outcome">
            <option value="">All outcomes</option>
            {OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {o.replace(/_/g, " ").toLowerCase()}
              </option>
            ))}
          </select>
          {filtered && (
            <button
              className="chip"
              onClick={() => {
                setInvite("");
                setCreator("");
                setDirection("");
                setKind("");
                setOutcome("");
                setQ("");
              }}
            >
              Clear filters
            </button>
          )}
        </div>
        {filtered && (
          <div className="tiny muted" style={{ marginTop: 8 }}>
            Showing {shown.length} of {log.entries.length} entries
          </div>
        )}
      </section>

      <section className="panel log-panel">
        {shown.length === 0 && <p className="muted small">Nothing matches these filters.</p>}
        <ol className="log-list">
          {shown.map((e) => {
            const d = e.at_ist.slice(0, 10);
            const header = d !== day;
            day = d;
            const isOpen = open.has(e.ref);
            return (
              <Fragment key={e.ref}>
                {header && <li className="log-day">{new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</li>}
                <li className={`log-row log-${e.direction} ${e.kind === "error" ? "log-error" : ""}`}>
                  <button className="log-line" onClick={() => toggle(e.ref)} aria-expanded={isOpen}>
                    <time className="log-time" dateTime={e.at} title={utcTitle(e.at)}>
                      {fmtTime(e)}
                    </time>
                    <span className={`log-dir log-dir-${e.direction}`}>{DIR_LABEL[e.direction]}</span>
                    <span className="log-kind">{e.kind}</span>
                    <span className="log-summary">{e.summary}</span>
                    {e.rule && <span className="rule">{e.rule}</span>}
                  </button>
                  <div className="log-meta tiny muted">
                    {e.invite_id ? (
                      <Link href={`/runs/${runId}/invitations/${encodeURIComponent(e.invite_id)}`}>
                        {e.invite_id}
                        {e.creator ? ` · ${e.creator}` : ""} → thread
                      </Link>
                    ) : (
                      "run"
                    )}
                    {e.outcome && e.outcome !== "OPEN" && <span> · now {e.outcome.replace(/_/g, " ").toLowerCase()}</span>}
                  </div>
                  {isOpen && <EntryDetails e={e} />}
                </li>
              </Fragment>
            );
          })}
        </ol>
      </section>
    </>
  );
}
