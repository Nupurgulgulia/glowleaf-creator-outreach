"use client";

import { useState } from "react";

export interface DecisionInvitation {
  invite_id: string;
  creator_name: string;
  outcome: string | null;
  standard_fee: number;
  max_fee: number;
  offered_fee: number | null;
  escalation_reason: string | null;
  resolution: string | null;
  resolved_fee: number | null;
  resolved_at: string | null;
  resolution_note: string | null;
}

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/**
 * The manager's decision on an escalated invitation. Approving sends the creator one confirmation at the chosen fee
 * (never above max); declining sends one polite close. Either way the creator is emailed by the app.
 */
export function DecisionPanel({ runId, inv, onDone }: { runId: string; inv: DecisionInvitation; onDone: () => void }) {
  const [fee, setFee] = useState(String(inv.offered_fee ?? inv.standard_fee));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"APPROVE" | "DECLINE" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (inv.outcome !== "ESCALATED") return null;

  if (inv.resolution) {
    return (
      <div className={`decision decision-done ${inv.resolution === "APPROVED" ? "decision-approved" : "decision-declined"}`}>
        <h4 style={{ marginTop: 0 }}>Manager decision</h4>
        <p className="small" style={{ margin: 0 }}>
          <strong>{inv.resolution === "APPROVED" ? `Approved at ${inr(inv.resolved_fee ?? 0)}` : "Declined"}</strong>
          {inv.resolved_at && <span className="muted"> · {new Date(inv.resolved_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>}
        </p>
        <p className="small muted" style={{ margin: "4px 0 0" }}>
          {inv.resolution === "APPROVED" ? "The creator was sent a confirmation at this fee." : "The creator was sent a polite no."} The summary still lists this
          invitation as ESCALATED, which is what it was when the summary went out.
        </p>
        {inv.resolution_note && <p className="small" style={{ margin: "6px 0 0" }}>Note: {inv.resolution_note}</p>}
      </div>
    );
  }

  const feeNum = Number(fee);
  const feeError = !Number.isInteger(feeNum) || feeNum <= 0 ? "Enter a whole number of rupees." : feeNum > inv.max_fee ? `The approved maximum is ${inr(inv.max_fee)}.` : null;

  async function decide(decision: "APPROVE" | "DECLINE") {
    const question =
      decision === "APPROVE"
        ? `Approve ${inv.creator_name}'s request and confirm at ${inr(feeNum)}? The creator will be emailed a confirmation now.`
        : `Decline ${inv.creator_name}'s request? The creator will be emailed a polite no now.`;
    if (!window.confirm(question)) return;
    setBusy(decision);
    setError(null);
    try {
      const res = await fetch(`/api/runs/${runId}/invitations/${encodeURIComponent(inv.invite_id)}/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, fee: decision === "APPROVE" ? feeNum : undefined, note: note.trim() || undefined }),
      });
      const b = await res.json();
      if (!res.ok) throw new Error(b.message ?? `HTTP ${res.status}`);
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="decision">
      <div className="row-between">
        <h4 style={{ margin: 0 }}>Your decision needed</h4>
        <span className="pill pill-escalated">ESCALATED</span>
      </div>
      <div className="decision-fees small muted" style={{ marginTop: 6 }}>
        Standard {inr(inv.standard_fee)} · max {inr(inv.max_fee)}
        {inv.offered_fee != null && <> · on the table {inr(inv.offered_fee)}</>}
      </div>
      <label className="small decision-label" htmlFor={`fee-${inv.invite_id}`}>
        Fee to confirm if you approve
      </label>
      <div className="decision-row">
        <span className="decision-prefix">₹</span>
        <input
          id={`fee-${inv.invite_id}`}
          className="decision-input"
          inputMode="numeric"
          value={fee}
          onChange={(e) => setFee(e.target.value.replace(/[^\d]/g, ""))}
          aria-invalid={!!feeError}
        />
        <button type="button" className="chip" onClick={() => setFee(String(inv.standard_fee))}>
          Standard
        </button>
        <button type="button" className="chip" onClick={() => setFee(String(inv.max_fee))}>
          Max
        </button>
      </div>
      {feeError && <div className="small c-bad">{feeError}</div>}
      <textarea className="sim-input" rows={2} placeholder="Internal note (optional, not sent to the creator)" value={note} onChange={(e) => setNote(e.target.value)} style={{ marginTop: 8 }} />
      <div className="decision-actions">
        <button className="btn" disabled={!!busy || !!feeError} onClick={() => decide("APPROVE")}>
          {busy === "APPROVE" ? "Sending..." : `Approve at ${feeError ? "…" : inr(feeNum)}`}
        </button>
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => decide("DECLINE")}>
          {busy === "DECLINE" ? "Sending..." : "Decline politely"}
        </button>
      </div>
      <p className="tiny muted" style={{ margin: "8px 0 0" }}>The app emails the creator for you. The fee can never go above the approved maximum.</p>
      {error && <p className="alert alert-bad small">{error}</p>}
    </div>
  );
}
