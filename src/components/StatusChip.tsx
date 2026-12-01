"use client";

import { useEffect, useRef, useState } from "react";

/** What each mail mode means, in plain words. */
const MODES: Record<string, { label: string; detail: string }> = {
  LIVE: { label: "Emails: live", detail: "Emails go to the real creators and managers in the workbook." },
  TEST_DELIVERY: {
    label: "Emails: test mode",
    detail:
      "Every email is really sent, but to the test inbox instead of the creators and managers, because no sending domain is verified yet. Each one says who it was meant for. The app's records still show the real recipients.",
  },
  DRY_RUN: { label: "Emails: off", detail: "Nothing is sent. Every email is only recorded in the app, so you can see what would have gone out." },
};

/**
 * Shows which email mode the app is in (read live from /api/health). Click it for a one-line explanation.
 * It is information, not an action.
 */
export function StatusChip() {
  const [state, setState] = useState<{ ok: boolean; mode: string } | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((h) => setState({ ok: !!h.ok, mode: h.mail_mode }))
      .catch(() => setState({ ok: false, mode: "DOWN" }));
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (!state) return null;
  const info = state.ok ? (MODES[state.mode] ?? { label: "Online", detail: "The service is running." }) : { label: "Service unreachable", detail: "The app could not reach its own health check. Try refreshing." };

  return (
    <div className="status-wrap" ref={box}>
      <button
        type="button"
        className={`status-chip ${state.ok ? "" : "status-down"}`}
        aria-expanded={open}
        aria-label={`${info.label}. What does this mean?`}
        onClick={() => setOpen((o) => !o)}
      >
        {info.label}
      </button>
      {open && (
        <div className="status-pop" role="dialog" aria-label="Email mode">
          <strong>{info.label}</strong>
          <p>{info.detail}</p>
        </div>
      )}
    </div>
  );
}
