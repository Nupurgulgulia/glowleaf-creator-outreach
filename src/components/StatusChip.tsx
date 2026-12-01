"use client";

import { useEffect, useState } from "react";

const MODE: Record<string, string> = { LIVE: "Live email", TEST_DELIVERY: "Test delivery", DRY_RUN: "Dry run (no email)" };

/** Live status from /api/health: whether the service answers and which mail mode it is in. */
export function StatusChip() {
  const [state, setState] = useState<{ ok: boolean; label: string } | null>(null);
  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((h) => setState({ ok: !!h.ok, label: MODE[h.mail_mode] ?? "Online" }))
      .catch(() => setState({ ok: false, label: "Service unreachable" }));
  }, []);
  if (!state) return null;
  return (
    <a href="/api/health" className={`status-chip ${state.ok ? "" : "status-down"}`} title="Service health">
      {state.label}
    </a>
  );
}
