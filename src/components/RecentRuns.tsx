"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

interface RunRow {
  id: string;
  status: string;
  created_at: string;
  source_filename: string | null;
  invitations: number;
  open: number;
}

export function RecentRuns() {
  const [runs, setRuns] = useState<RunRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/runs?limit=8")
      .then((r) => r.json())
      .then((b) => (b.runs ? setRuns(b.runs) : setError(b.message ?? "Could not load runs")))
      .catch((e) => setError(e.message));
  }, []);

  return (
    <section className="panel">
      <div className="row-between">
        <h2>Recent runs</h2>
        <Link href="/runs" className="small">
          See all runs on the dashboard →
        </Link>
      </div>
      {error && <p className="muted small">{error}</p>}
      {!runs && !error && <p className="muted small">Loading...</p>}
      {runs && runs.length === 0 && <p className="muted small">No runs yet. Upload a workbook to start one.</p>}
      {runs && runs.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Started</th>
              <th>File</th>
              <th>Status</th>
              <th>Invitations</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id}>
                <td className="nowrap">
                  <Link href={`/runs/${r.id}`}>{new Date(r.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</Link>
                </td>
                <td>{r.source_filename ?? "-"}</td>
                <td>
                  <span className={`pill pill-${r.status.toLowerCase()}`}>{r.status}</span>
                </td>
                <td>{r.status === "REJECTED" ? "-" : `${r.invitations - r.open} of ${r.invitations} closed`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
