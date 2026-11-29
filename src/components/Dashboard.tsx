"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Rubric } from "./Rubric";

interface RunRow {
  id: string;
  status: string;
  created_at: string;
  summary_sent_at: string | null;
  source_filename: string | null;
  invitations: number;
  open: number;
  confirmed: number;
  declined: number;
  no_response: number;
  escalated: number;
  agreed_total: number;
}

const POLL_MS = 10000;
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
type Filter = "ALL" | "RUNNING" | "COMPLETE" | "REJECTED";

export function Dashboard() {
  const [runs, setRuns] = useState<RunRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("ALL");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/runs?limit=200");
      const b = await r.json();
      if (!r.ok) throw new Error(b.message ?? `HTTP ${r.status}`);
      setRuns(b.runs);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const totals = useMemo(() => {
    const ok = (runs ?? []).filter((r) => r.status !== "REJECTED");
    const sum = (k: keyof RunRow) => ok.reduce((a, r) => a + Number(r[k] ?? 0), 0);
    return {
      runs: runs?.length ?? 0,
      rejected: (runs ?? []).filter((r) => r.status === "REJECTED").length,
      invitations: sum("invitations"),
      open: sum("open"),
      confirmed: sum("confirmed"),
      declined: sum("declined"),
      no_response: sum("no_response"),
      escalated: sum("escalated"),
      agreed: sum("agreed_total"),
    };
  }, [runs]);

  const shown = (runs ?? []).filter((r) => filter === "ALL" || r.status === filter);

  return (
    <>
      <section className="panel">
        <div className="row-between">
          <div>
            <h1 className="run-title">Dashboard</h1>
            <div className="muted small">Every workbook uploaded so far. Click a run to open its board.</div>
          </div>
          <Link href="/" className="btn">
            Upload a workbook
          </Link>
        </div>
        <div className="stats">
          <div className="stat">
            <div className="stat-n">{totals.runs}</div>
            <div className="stat-l">runs ({totals.rejected} rejected)</div>
          </div>
          <div className="stat">
            <div className="stat-n">{totals.invitations}</div>
            <div className="stat-l">invitations</div>
          </div>
          <div className="stat stat-confirmed">
            <div className="stat-n">{totals.confirmed}</div>
            <div className="stat-l">confirmed</div>
          </div>
          <div className="stat stat-declined">
            <div className="stat-n">{totals.declined}</div>
            <div className="stat-l">declined</div>
          </div>
          <div className="stat stat-no_response">
            <div className="stat-n">{totals.no_response}</div>
            <div className="stat-l">no response</div>
          </div>
          <div className="stat stat-escalated">
            <div className="stat-n">{totals.escalated}</div>
            <div className="stat-l">escalated</div>
          </div>
          <div className="stat">
            <div className="stat-n">{totals.open}</div>
            <div className="stat-l">still open</div>
          </div>
          <div className="stat">
            <div className="stat-n">{inr(totals.agreed)}</div>
            <div className="stat-l">agreed fees</div>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="row-between">
          <h2>Runs</h2>
          <div className="tabs tabs-inline">
            {(["ALL", "RUNNING", "COMPLETE", "REJECTED"] as const).map((f) => (
              <button key={f} className={`tab ${filter === f ? "tab-on" : ""}`} onClick={() => setFilter(f)}>
                {f === "ALL" ? "All" : f.charAt(0) + f.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>
        {error && <p className="alert alert-bad small">{error}</p>}
        {!runs && !error && <p className="muted small">Loading...</p>}
        {runs && shown.length === 0 && (
          <p className="muted small">{runs.length === 0 ? "No runs yet. Upload a workbook to start one." : "No runs match this filter."}</p>
        )}
        {shown.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>File</th>
                  <th>Status</th>
                  <th className="num">Invites</th>
                  <th className="num">Confirmed</th>
                  <th className="num">Declined</th>
                  <th className="num">No response</th>
                  <th className="num">Escalated</th>
                  <th className="num">Open</th>
                  <th className="num">Agreed fees</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const rejected = r.status === "REJECTED";
                  const cell = (n: number) => (rejected ? "-" : n);
                  return (
                    <tr key={r.id}>
                      <td className="nowrap">
                        <Link href={`/runs/${r.id}`}>{new Date(r.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</Link>
                      </td>
                      <td>
                        <Link href={`/runs/${r.id}`}>{r.source_filename ?? "workbook"}</Link>
                      </td>
                      <td>
                        <span className={`pill pill-${r.status.toLowerCase()}`}>{r.status}</span>
                      </td>
                      <td className="num">{cell(r.invitations)}</td>
                      <td className="num c-ok">{cell(r.confirmed)}</td>
                      <td className="num c-bad">{cell(r.declined)}</td>
                      <td className="num">{cell(r.no_response)}</td>
                      <td className="num c-warn">{cell(r.escalated)}</td>
                      <td className="num">{cell(r.open)}</td>
                      <td className="num nowrap">{rejected ? "-" : inr(r.agreed_total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Rubric />
    </>
  );
}
