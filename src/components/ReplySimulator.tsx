"use client";

import { useState } from "react";

const SAMPLES = [
  "Yes, happy to do it",
  "Could you do 12k?",
  "I charge 18,000, I have 200k followers and another offer",
  "Okay, 14,000 works",
  "Can I keep exclusivity for 3 months?",
  "Can you also run my reel in your paid ads?",
  "hmm, maybe",
  "haan, 12k mein theek hai",
  "Not interested, thanks",
  "Please stop emailing me",
  "I am out of office until Monday",
];

interface Result {
  ok: boolean;
  text: string;
}

export function ReplySimulator({ runId, inviteId, from, closed, onSent }: { runId: string; inviteId: string; from: string; closed: boolean; onSent: () => void }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function send() {
    if (!body.trim()) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/replies", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ run_id: runId, invite_id: inviteId, from, subject: `Re: [${inviteId}]`, body }),
      });
      const b = await res.json().catch(() => ({}));
      if (res.status === 202) {
        const c = b.classification ?? {};
        setResult({
          ok: true,
          text: `${b.rule} · read as ${c.intent}${c.fee != null ? ` ${c.fee}` : ""} (${b.classifier}) → ${b.invitation?.outcome ?? b.invitation?.stage}${
            b.emails_sent?.length ? ` · sent ${b.emails_sent.join(", ")}` : " · no email sent"
          }`,
        });
        setBody("");
      } else {
        setResult({ ok: false, text: b.message ?? `HTTP ${res.status}` });
      }
      onSent();
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sim">
      <h4>Reply as the creator</h4>
      {closed && <p className="small muted">This invitation is closed. A reply now is logged and nothing is sent.</p>}
      <div className="chips">
        {SAMPLES.map((s) => (
          <button key={s} className="chip" onClick={() => setBody(s)} type="button">
            {s}
          </button>
        ))}
      </div>
      <textarea className="sim-input" rows={3} value={body} placeholder={`Reply from ${from}`} onChange={(e) => setBody(e.target.value)} />
      <div className="row-between">
        <span className="small muted">From {from}</span>
        <button className="btn" disabled={busy || !body.trim()} onClick={send} type="button">
          {busy ? "Reading..." : "Send reply"}
        </button>
      </div>
      {result && <p className={`small alert ${result.ok ? "alert-ok" : "alert-bad"}`}>{result.text}</p>}
    </div>
  );
}
