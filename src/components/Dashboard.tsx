"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Rubric } from "./Rubric";
import { IconArrow, IconCheck, IconClock, IconFile, IconFlag, IconMail, IconPipeline, IconRupee } from "./Icons";
import {
  ChartCard,
  Columns,
  FeeRanges,
  HBars,
  LineArea,
  OUTCOME_SERIES,
  SegmentedBar,
  Sparkline,
  fmtInr,
  fmtInrCompact,
  fmtInt,
  pct,
  type Column,
  type HBarRow,
} from "./charts";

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

interface Inv {
  run_id: string;
  run_created_at: string;
  invite_id: string;
  creator_name: string;
  campaign: string;
  outcome: string | null;
  stage: string;
  agreed_fee: number | null;
  standard_fee: number;
  max_fee: number;
  reminder_count: number;
  clarification_count: number;
  counter_count: number;
  replied: boolean;
  closed_at: string | null;
  rule: string | null;
  reason: string | null;
  manager_email: string;
  escalation_reason: string | null;
  resolution: string | null;
  resolved_fee: number | null;
  resolved_at: string | null;
}

interface Data {
  generated_at: string;
  runs: RunRow[];
  invitations: Inv[];
  emails: { run_id: string; kind: string; status: string; n: number }[];
}

type Range = "all" | "today" | "7d" | "30d";
const RANGES: { key: Range; label: string }[] = [
  { key: "all", label: "All time" },
  { key: "today", label: "Today" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
];

const RULES: Record<string, { label: string; outcome: string }> = {
  D3: { label: "Said yes to the offer", outcome: "CONFIRMED" },
  D4: { label: "Asked at or below standard", outcome: "CONFIRMED" },
  D5: { label: "Asked within max", outcome: "CONFIRMED" },
  D2: { label: "Off-brief request", outcome: "ESCALATED" },
  D13: { label: "No reply after reminder", outcome: "NO_RESPONSE" },
  D1: { label: "Opted out", outcome: "DECLINED" },
  D7: { label: "Above max after counter", outcome: "DECLINED" },
  D8: { label: "Said no", outcome: "DECLINED" },
  D10: { label: "Unclear after clarifying", outcome: "DECLINED" },
  D15: { label: "Question answered", outcome: "" },
  T_HARD_STOP: { label: "Time limit reached", outcome: "" },
  T_DELIVERY_FAILED: { label: "Email could not be delivered", outcome: "ESCALATED" },
};
const COLOR: Record<string, string> = Object.fromEntries(OUTCOME_SERIES.map((s) => [s.key, s.color]));

const EMAIL_LABELS: Record<string, string> = {
  INVITE: "Invitation",
  REMINDER: "Reminder",
  CLARIFY: "Clarifying question",
  COUNTER: "Counter offer",
  CONFIRM: "Confirmation",
  DECLINE: "Polite no",
  HOLD: "Hold note",
  INFO_ANSWER: "Answer to a question",
  RESOLVE_CONFIRM: "Manager-approved confirmation",
  RESOLVE_DECLINE: "Manager-declined close",
  ESCALATION: "Escalation to manager",
  SUMMARY: "Manager summary",
  FILE_ERROR: "File-problem report",
};

const shortDate = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const shortTime = (s: string) => new Date(s).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
const longDate = (s: string) => new Date(s).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

function since(range: Range): number {
  const now = Date.now();
  if (range === "today") {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  if (range === "7d") return now - 7 * 864e5;
  if (range === "30d") return now - 30 * 864e5;
  return 0;
}

function escalationKind(reason: string | null): string {
  const r = (reason ?? "").toLowerCase();
  if (r.includes("exclusiv")) return "Exclusivity";
  if (/reuse|ads|paid|whitelist|boost|usage/.test(r)) return "Content reuse in ads";
  if (r.includes("deliver")) return "Email could not be delivered";
  if (r.includes("fee check") || r.includes("guardrail")) return "Failed the fee safety check";
  if (r.includes("advance")) return "Payment advance";
  if (r.includes("free products")) return "Free products";
  if (r.includes("deliverables")) return "Extra or different deliverables";
  if (r.includes("deadline")) return "Deadline change";
  if (r.includes("contract")) return "Contract";
  if (r.includes("bounced")) return "Email bounced";
  return "Other";
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const minutes = (m: number | null) => (m == null ? "-" : m < 1 ? "<1 min" : m < 90 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`);

export function Dashboard() {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [range, setRange] = useState<Range>("all");
  const [campaign, setCampaign] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/dashboard");
      const b = await r.json();
      if (!r.ok) throw new Error(b.message ?? `HTTP ${r.status}`);
      setData(b);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  const campaigns = useMemo(() => [...new Set((data?.invitations ?? []).map((i) => i.campaign))].sort(), [data]);

  const view = useMemo(() => {
    if (!data) return null;
    const from = since(range);
    const inRange = (d: string) => new Date(d).getTime() >= from;
    const invs = data.invitations.filter((i) => inRange(i.run_created_at) && (campaign === "ALL" || i.campaign === campaign));
    const runIdsWithInvs = new Set(invs.map((i) => i.run_id));
    const runs = data.runs
      .filter((r) => inRange(r.created_at))
      .filter((r) => (campaign === "ALL" ? true : runIdsWithInvs.has(r.id)))
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    const goodRuns = runs.filter((r) => r.status !== "REJECTED");
    const runIds = new Set(runs.map((r) => r.id));
    const emails = data.emails.filter((e) => runIds.has(e.run_id));

    const count = (o: string | null) => invs.filter((i) => i.outcome === o).length;
    const outcomes = {
      CONFIRMED: count("CONFIRMED"),
      ESCALATED: count("ESCALATED"),
      NO_RESPONSE: count("NO_RESPONSE"),
      DECLINED: count("DECLINED"),
      OPEN: count(null),
    };
    const closed = invs.length - outcomes.OPEN;
    const confirmed = invs.filter((i) => i.outcome === "CONFIRMED" && i.agreed_fee != null);
    const agreed = confirmed.reduce((a, i) => a + (i.agreed_fee ?? 0), 0);
    const headroom = confirmed.reduce((a, i) => a + (i.max_fee - (i.agreed_fee ?? 0)), 0);
    const atStandard = confirmed.filter((i) => i.agreed_fee! <= i.standard_fee).length;
    const replied = invs.filter((i) => i.replied).length;
    const closeMins = invs.filter((i) => i.closed_at).map((i) => (new Date(i.closed_at!).getTime() - new Date(i.run_created_at).getTime()) / 60000);

    const perRun = new Map<string, Inv[]>();
    for (const i of invs) perRun.set(i.run_id, [...(perRun.get(i.run_id) ?? []), i]);

    return { runs, goodRuns, invs, emails, outcomes, closed, confirmed, agreed, headroom, atStandard, replied, closeMins, perRun };
  }, [data, range, campaign]);

  if (error && !data) return <p className="alert alert-bad">{error}</p>;
  if (!data || !view) return <p className="muted">Loading the dashboard...</p>;

  const v = view;
  const sameDay = new Set(v.goodRuns.map((r) => shortDate(r.created_at))).size === 1;
  const runLabel = (r: RunRow) => (sameDay ? shortTime(r.created_at) : v.goodRuns.length > 8 ? shortDate(r.created_at) : `${shortDate(r.created_at)} ${shortTime(r.created_at)}`);

  /* ---- chart data ---- */
  const outcomeParts = OUTCOME_SERIES.map((s) => ({ ...s, value: v.outcomes[s.key as keyof typeof v.outcomes] })).filter((p) => p.key !== "OPEN" || p.value > 0);

  const perRunColumns: Column[] = v.goodRuns.map((r) => {
    const list = v.perRun.get(r.id) ?? [];
    const c = (o: string | null) => list.filter((i) => i.outcome === o).length;
    return {
      key: r.id,
      label: runLabel(r),
      title: `${r.source_filename ?? "Run"} · ${longDate(r.created_at)}`,
      values: { CONFIRMED: c("CONFIRMED"), ESCALATED: c("ESCALATED"), NO_RESPONSE: c("NO_RESPONSE"), DECLINED: c("DECLINED"), OPEN: c(null) },
      note: "Click to open this run",
      onClick: () => router.push(`/runs/${r.id}`),
    };
  });
  const runSeries = OUTCOME_SERIES.filter((s) => s.key !== "OPEN" || v.outcomes.OPEN > 0);

  const ruleCounts = new Map<string, number>();
  for (const i of v.invs) if (i.outcome && i.rule) ruleCounts.set(i.rule, (ruleCounts.get(i.rule) ?? 0) + 1);
  const ruleOrder = ["D3", "D4", "D5", "D2", "T_DELIVERY_FAILED", "D13", "T_HARD_STOP", "D1", "D7", "D8", "D10"];
  const ruleRows: HBarRow[] = [...ruleCounts.entries()]
    .sort((a, b) => (ruleOrder.indexOf(a[0]) + 99) % 99 - ((ruleOrder.indexOf(b[0]) + 99) % 99) || b[1] - a[1])
    .map(([rule, n]) => {
      const sample = v.invs.find((i) => i.rule === rule);
      const outcome = RULES[rule]?.outcome || sample?.outcome || "";
      return { key: rule, label: `${rule.replace("T_", "")} · ${RULES[rule]?.label ?? rule}`, value: n, color: COLOR[outcome] ?? "var(--seq-2)", tag: outcome.replace("_", " ").toLowerCase() || "count", hint: sample?.reason ? `e.g. "${sample.reason}"` : undefined };
    });

  const negotiated = v.invs.filter((i) => i.counter_count > 0 || i.clarification_count > 0).length;
  const funnel: HBarRow[] = [
    { key: "inv", label: "Invited", value: v.invs.length, color: "var(--seq-1)", hint: "Every invitation sent at the standard fee" },
    { key: "rep", label: "Replied", value: v.replied, color: "var(--seq-2)", hint: "Creator wrote back at least once" },
    { key: "neg", label: "Needed a follow-up", value: negotiated, color: "var(--seq-3)", hint: "A counter offer or a clarifying question was sent" },
    { key: "con", label: "Confirmed", value: v.outcomes.CONFIRMED, color: "var(--seq-4)", hint: "Agreed a fee at or below max" },
  ];

  const feeRows = [...v.confirmed]
    .sort((a, b) => b.run_created_at.localeCompare(a.run_created_at) || a.invite_id.localeCompare(b.invite_id))
    .slice(0, 14)
    .map((i) => ({ key: `${i.run_id}:${i.invite_id}`, label: i.creator_name, sub: `${i.invite_id} · ${shortDate(i.run_created_at)}`, standard: i.standard_fee, max: i.max_fee, agreed: i.agreed_fee! }));

  let cumulative = 0;
  const feeLine = v.goodRuns.map((r) => {
    const fees = (v.perRun.get(r.id) ?? []).filter((i) => i.outcome === "CONFIRMED").reduce((a, i) => a + (i.agreed_fee ?? 0), 0);
    cumulative += fees;
    return {
      key: r.id,
      label: runLabel(r),
      title: `${r.source_filename ?? "Run"} · ${longDate(r.created_at)}`,
      value: cumulative,
      extra: [{ label: "This run", value: fmtInr(fees) }],
    };
  });

  const BINS: [string, number][] = [["< 1 min", 1], ["1–5 min", 5], ["5–15 min", 15], ["15–30 min", 30], ["30–60 min", 60], ["1–2 h", 120], ["> 2 h", Infinity]];
  const binCounts = BINS.map(([label, hi], k) => ({ label, n: v.closeMins.filter((m) => m < hi && (k === 0 || m >= BINS[k - 1][1])).length }));
  const closeColumns: Column[] = binCounts.map((b) => ({ key: b.label, label: b.label, title: `Closed ${b.label} after upload`, values: { n: b.n } }));
  const medianClose = median(v.closeMins);

  const byKind = new Map<string, number>();
  for (const e of v.emails) byKind.set(e.kind, (byKind.get(e.kind) ?? 0) + e.n);
  const totalEmails = [...byKind.values()].reduce((a, b) => a + b, 0);
  const failedEmails = v.emails.filter((e) => e.status === "FAILED").reduce((a, e) => a + e.n, 0);
  const emailRows: HBarRow[] = Object.keys(EMAIL_LABELS)
    .filter((k) => byKind.get(k))
    .map((k) => ({ key: k, label: EMAIL_LABELS[k], value: byKind.get(k)!, tag: "emails" }));

  const escRows = new Map<string, number>();
  for (const i of v.invs.filter((i) => i.outcome === "ESCALATED")) {
    const k = escalationKind(i.reason);
    escRows.set(k, (escRows.get(k) ?? 0) + 1);
  }
  const escalationRows: HBarRow[] = [...escRows.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ key: k, label: k, value: n, color: "var(--o-escalated)", tag: "escalations" }));

  const escalated = v.invs.filter((i) => i.outcome === "ESCALATED");
  const pending = escalated.filter((i) => !i.resolution);
  const decisionRows: HBarRow[] = [
    { key: "APPROVED", label: "Approved by manager", value: escalated.filter((i) => i.resolution === "APPROVED").length, color: "var(--o-confirmed)", tag: "escalations" },
    { key: "DECLINED", label: "Declined by manager", value: escalated.filter((i) => i.resolution === "DECLINED").length, color: "var(--o-declined)", tag: "escalations" },
    { key: "PENDING", label: "Waiting for a decision", value: pending.length, color: "var(--o-escalated)", tag: "escalations" },
  ];
  const approvedFees = escalated.filter((i) => i.resolution === "APPROVED").reduce((a, i) => a + (i.resolved_fee ?? 0), 0);

  const sparkRuns = v.goodRuns.slice(-12);
  const runInvs = (r: RunRow) => v.perRun.get(r.id) ?? [];
  const rateOf = (list: Inv[]) => {
    const c = list.filter((i) => i.outcome).length;
    return c ? (list.filter((i) => i.outcome === "CONFIRMED").length / c) * 100 : 0;
  };

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayCount = v.invs.filter((i) => new Date(i.run_created_at).getTime() >= todayStart.getTime()).length;
  const recentCards = [...v.goodRuns].reverse().slice(0, 4);
  const runningCount = v.runs.filter((r) => r.status === "RUNNING").length;
  const pipelineCols = [
    { key: "OPEN", label: "Open", value: v.outcomes.OPEN },
    { key: "CONFIRMED", label: "Confirmed", value: v.outcomes.CONFIRMED },
    { key: "ESCALATED", label: "Escalated", value: v.outcomes.ESCALATED },
    { key: "NO_RESPONSE", label: "No reply", value: v.outcomes.NO_RESPONSE },
    { key: "DECLINED", label: "Declined", value: v.outcomes.DECLINED },
  ];
  const pipeMax = Math.max(...pipelineCols.map((c) => c.value), 0);

  const shownRuns = [...v.runs].reverse().filter((r) => statusFilter === "ALL" || r.status === statusFilter);

  return (
    <div className={loading && data ? "" : undefined}>
      <div className="dash-head">
        <div>
          <span className="eyebrow">
            {fmtInt(v.runs.length)} upload{v.runs.length === 1 ? "" : "s"} · updated {shortTime(data.generated_at)}
          </span>
          <h1>
            {greeting()}
            <span className="soft">Let&apos;s close every creator.</span>
          </h1>
        </div>
      </div>

      <div className="filters" role="group" aria-label="Filters" style={{ marginTop: 16 }}>
        <div className="seg" role="group" aria-label="Date range">
          {RANGES.map((r) => (
            <button key={r.key} aria-pressed={range === r.key} onClick={() => setRange(r.key)}>
              {r.label}
            </button>
          ))}
        </div>
        <select className="select" value={campaign} onChange={(e) => setCampaign(e.target.value)} aria-label="Campaign">
          <option value="ALL">All campaigns</option>
          {campaigns.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        {error && <span className="small c-bad">Refresh failed: {error}</span>}
      </div>

      <div>
        <div className="overview">
          <div>
            <div className="big-number">
              <span className="value">{fmtInt(v.invs.length)}</span>
              <span className="label">
                Invitations sent
                <strong>
                  +{fmtInt(todayCount)} today
                </strong>
              </span>
            </div>

            <div className="section-title">
              <h2>Outcomes</h2>
              <span className="small muted">{fmtInt(v.closed)} of {fmtInt(v.invs.length)} closed</span>
            </div>
            <div className="readiness">
              {outcomeParts.map((p) => {
                const maxPart = Math.max(...outcomeParts.map((o) => o.value), 1);
                const share = p.value / maxPart;
                return (
                  <div key={p.key} title={`${p.label}: ${p.value} (${pct(p.value, v.invs.length)})`}>
                    <div className="ready-pill">
                      <div className="ready-fill" style={{ width: `${Math.max(share * 100, 0)}%`, background: `var(--g-${p.key.toLowerCase()})` }}>
                        <span className="ready-knob" />
                      </div>
                    </div>
                    <div className="ready-meta">
                      <span>{p.label}</span>
                      <strong>{fmtInt(p.value)}</strong>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="section-title">
              <h2>
                Recent runs <span className="rule">{fmtInt(v.goodRuns.length)}</span>
              </h2>
              <a href="#all-runs" className="small muted">
                View all
              </a>
            </div>
            {recentCards.length ? (
              <div className="run-cards">
                {recentCards.map((r, k) => {
                  const list = runInvs(r);
                  const closedN = list.filter((i) => i.outcome).length;
                  const confirmedN = list.filter((i) => i.outcome === "CONFIRMED").length;
                  const ticksOn = list.length ? Math.round((closedN / list.length) * 24) : 0;
                  return (
                    <Link key={r.id} href={`/runs/${r.id}`} className={`run-card g${k % 5}`}>
                      <div className="run-card-top">
                        <div className="run-card-id">
                          <span className="run-card-icon">
                            <IconFile size={16} />
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div className="run-card-name">{r.source_filename ?? "Workbook"}</div>
                            <div className="run-card-sub">{longDate(r.created_at)}</div>
                          </div>
                        </div>
                        <span className="run-card-arrow">
                          <IconArrow size={14} />
                        </span>
                      </div>
                      <div>
                        <div className="cap">Closed</div>
                        <div className="big">
                          {closedN}
                          <small>/{list.length}</small>
                        </div>
                      </div>
                      <div>
                        <div className="pct">{pct(confirmedN, list.length)} confirmed</div>
                        <div className="ticks" aria-hidden>
                          {Array.from({ length: 24 }, (_, t) => (
                            <span key={t} className={t < ticksOn ? "" : "off"} />
                          ))}
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <EmptyMsg>No runs in this range yet.</EmptyMsg>
            )}
          </div>

          <div className="side-stack">
            <div className="mini-kpis">
              <div className="mini">
                <div className="mini-top">
                  <span className="mini-icon">
                    <IconCheck size={16} />
                  </span>
                </div>
                <div>
                  <div className="mini-l">Confirmation rate</div>
                  <div className="mini-v">{pct(v.outcomes.CONFIRMED, v.closed)}</div>
                  <div className="mini-s">
                    {fmtInt(v.outcomes.CONFIRMED)}/{fmtInt(v.closed)} closed
                  </div>
                </div>
              </div>
              <div className="mini">
                <div className="mini-top">
                  <span className="mini-icon">
                    <IconRupee size={16} />
                  </span>
                </div>
                <div>
                  <div className="mini-l">Agreed fees</div>
                  <div className="mini-v">{fmtInrCompact(v.agreed)}</div>
                  <div className="mini-s">{fmtInrCompact(v.headroom)} under max</div>
                </div>
              </div>
              <a className="mini" href={pending.length ? `/runs/${pending[0].run_id}?invite=${encodeURIComponent(pending[0].invite_id)}` : "#all-runs"}>
                <div className="mini-top">
                  <span className="mini-icon">
                    <IconFlag size={16} />
                  </span>
                  <span className="mini-go">
                    <IconArrow size={13} />
                  </span>
                </div>
                <div>
                  <div className="mini-l">Waiting for you</div>
                  <div className="mini-v">{fmtInt(pending.length)}</div>
                  <div className="mini-s">{pending.length ? "escalations to decide" : "nothing pending"}</div>
                </div>
              </a>
            </div>

            <section className="card" aria-label="Outcome pipeline">
              <div className="card-head">
                <div className="card-head-l">
                  <span className="head-icon">
                    <IconPipeline />
                  </span>
                  <div>
                    <h2>Outcome pipeline</h2>
                    <div className="sub">Where every invitation stands</div>
                  </div>
                </div>
              </div>
              <div className="pipeline">
                {pipelineCols.map((c) => (
                  <div key={c.key} className="pipe-col" title={`${c.label}: ${c.value}`}>
                    <div className="pipe-track">
                      <div className="pipe-fill" style={{ height: `${pipeMax ? Math.max((c.value / pipeMax) * 100, c.value ? 8 : 0) : 0}%`, background: `var(--gv-${c.key.toLowerCase()})` }} />
                      <span className="pipe-n">{fmtInt(c.value)}</span>
                    </div>
                    <span className="pipe-l">{c.label}</span>
                  </div>
                ))}
              </div>
            </section>

            <Link className="list-row" href={pending.length ? `/runs/${pending[0].run_id}?invite=${encodeURIComponent(pending[0].invite_id)}` : "/runs"}>
              <span className="li-icon">
                <IconFlag size={17} />
              </span>
              <span className="li-main">
                <span className="li-title">Escalations</span>
                <span className="li-sub" style={{ display: "block" }}>
                  {pending.length === 0 ? "Nothing needs your decision" : pending.length === 1 ? `${pending[0].creator_name} needs a decision` : `${pending[0].creator_name} and ${pending.length - 1} more need a decision`}
                </span>
              </span>
              <span className={`tag ${pending.length ? "tag-warn" : "tag-ok"}`}>
                {pending.length ? "Needs decision" : "Clear"} <b>{pending.length}</b>
              </span>
              <span className="icon-btn">
                <IconArrow size={14} />
              </span>
            </Link>
            <a className="list-row" href="#all-runs">
              <span className="li-icon">
                <IconClock size={17} />
              </span>
              <span className="li-main">
                <span className="li-title">Runs in progress</span>
                <span className="li-sub" style={{ display: "block" }}>
                  Median time to close {minutes(medianClose)} · limit 2 hours
                </span>
              </span>
              <span className={`tag ${runningCount ? "tag-info" : "tag-muted"}`}>
                {runningCount ? "Running" : "Idle"} <b>{runningCount}</b>
              </span>
              <span className="icon-btn">
                <IconArrow size={14} />
              </span>
            </a>
            <a className="list-row" href="#insights">
              <span className="li-icon">
                <IconMail size={17} />
              </span>
              <span className="li-main">
                <span className="li-title">Emails sent</span>
                <span className="li-sub" style={{ display: "block" }}>
                  {pct(v.replied, v.invs.length)} of creators replied
                </span>
              </span>
              <span className={`tag ${failedEmails ? "tag-warn" : "tag-ok"}`}>
                {failedEmails ? `${failedEmails} failed` : "All delivered"} <b>{fmtInt(totalEmails)}</b>
              </span>
              <span className="icon-btn">
                <IconArrow size={14} />
              </span>
            </a>
          </div>
        </div>


        {pending.length > 0 && (
          <section className="panel">
            <div className="row-between">
              <div>
                <h2 style={{ margin: 0 }}>
                  <span className="needs" style={{ fontSize: 15 }} /> {pending.length} escalation{pending.length === 1 ? "" : "s"} waiting for your decision
                </h2>
                <div className="small muted">Open one to approve it at a fee up to the max, or decline it. The app emails the creator for you.</div>
              </div>
            </div>
            <div className="attention-list">
              {pending.slice(0, 8).map((i) => (
                <Link key={`${i.run_id}:${i.invite_id}`} className="attention-item" href={`/runs/${i.run_id}?invite=${encodeURIComponent(i.invite_id)}`}>
                  <strong>{i.invite_id}</strong>
                  <span>
                    {i.creator_name} <span className="muted small">· {i.escalation_reason ?? i.reason ?? "off-brief request"}</span>
                  </span>
                  <span className="small">Decide →</span>
                </Link>
              ))}
              {pending.length > 8 && <span className="small muted">and {pending.length - 8} more in the runs below.</span>}
            </div>
          </section>
        )}

        <div className="insights-title" id="insights">
          <h2>Insights</h2>
          <span className="small muted">Hover any chart for details · switch any chart to a table</span>
        </div>
        <div className="kpis" style={{ marginBottom: 16 }}>
          <Kpi label="Reply rate" value={pct(v.replied, v.invs.length)} sub={`${fmtInt(v.replied)} creators replied`} spark={sparkRuns.map((r) => { const l = runInvs(r); return l.length ? (l.filter((i) => i.replied).length / l.length) * 100 : 0; })} />
          <Kpi label="Agreed fees per run" value={fmtInrCompact(v.agreed)} sub={v.confirmed.length ? `avg ${fmtInr(v.agreed / v.confirmed.length)} per creator` : "no confirmations yet"} spark={sparkRuns.map((r) => runInvs(r).filter((i) => i.outcome === "CONFIRMED").reduce((a, i) => a + (i.agreed_fee ?? 0), 0))} />
          <Kpi label="Confirmation rate per run" value={pct(v.outcomes.CONFIRMED, v.closed)} sub={`${fmtInt(v.atStandard)} of ${fmtInt(v.confirmed.length)} at or below standard`} spark={sparkRuns.map((r) => rateOf(runInvs(r)))} color="var(--o-confirmed)" />
        </div>

        <div className="chart-grid">
          <ChartCard
            span={12}
            title="Outcome mix"
            sub={`Where all ${fmtInt(v.invs.length)} invitations ended up`}
            table={{ head: ["Outcome", "Invitations", "Share"], rows: outcomeParts.map((p) => [p.label, p.value, pct(p.value, v.invs.length)]), numeric: [false, true, true] }}
          >
            {v.invs.length ? (
              <>
                <SegmentedBar parts={outcomeParts} tall />
                <div className="tiny muted" style={{ margin: "16px 0 6px" }}>
                  Every invitation, one dot each. Click a dot to open it.
                </div>
                <div className="dotgrid" role="list">
                  {v.invs.map((i) => {
                    const key = i.outcome ?? "OPEN";
                    const label = `${i.invite_id} · ${i.creator_name} · ${key.replace("_", " ").toLowerCase()}${i.agreed_fee ? ` · ${fmtInr(i.agreed_fee)}` : ""}`;
                    return (
                      <button
                        key={`${i.run_id}:${i.invite_id}`}
                        role="listitem"
                        title={label}
                        aria-label={label}
                        style={{ ["--dot" as string]: COLOR[key] }}
                        onClick={() => router.push(`/runs/${i.run_id}?invite=${encodeURIComponent(i.invite_id)}`)}
                      />
                    );
                  })}
                </div>
              </>
            ) : (
              <EmptyMsg />
            )}
          </ChartCard>

          <ChartCard
            span={8}
            title="Outcomes per run"
            sub="Each column is one uploaded workbook. Click a column to open that run."
            table={{
              head: ["Run", "Confirmed", "Escalated", "No response", "Declined", "Open"],
              rows: perRunColumns.map((c) => [c.title ?? c.label, c.values.CONFIRMED, c.values.ESCALATED, c.values.NO_RESPONSE, c.values.DECLINED, c.values.OPEN]),
              numeric: [false, true, true, true, true, true],
            }}
          >
            <Columns columns={perRunColumns} series={runSeries} height={260} />
          </ChartCard>

          <ChartCard
            span={4}
            title="Why invitations closed"
            sub="The rule that decided each outcome"
            table={{ head: ["Rule", "Invitations"], rows: ruleRows.map((r) => [r.label, r.value]), numeric: [false, true] }}
          >
            <HBars rows={ruleRows} total={v.closed} />
          </ChartCard>

          <ChartCard
            span={6}
            title="Negotiation funnel"
            sub="How far invitations got, as a share of all invited"
            table={{ head: ["Stage", "Invitations", "Share of invited"], rows: funnel.map((f) => [f.label, f.value, pct(f.value, v.invs.length)]), numeric: [false, true, true] }}
          >
            <HBars rows={funnel} total={v.invs.length} />
          </ChartCard>

          <ChartCard
            span={6}
            title="Agreed fee vs the approved range"
            sub={`Latest ${feeRows.length} confirmations: dot is the agreed fee, bar runs standard → max`}
            table={{ head: ["Creator", "Invite", "Standard", "Agreed", "Max"], rows: feeRows.map((f) => [f.label, f.sub ?? "", fmtInr(f.standard), fmtInr(f.agreed), fmtInr(f.max)]), numeric: [false, false, true, true, true] }}
          >
            <FeeRanges rows={feeRows} />
          </ChartCard>

          <ChartCard
            span={6}
            title="Agreed fees over time"
            sub="Running total of confirmed fees, run by run"
            table={{ head: ["Run", "Running total"], rows: feeLine.map((p) => [p.title ?? p.label, fmtInr(p.value)]), numeric: [false, true] }}
          >
            <LineArea points={feeLine} format={fmtInr} name="Agreed so far" color="var(--o-confirmed)" />
          </ChartCard>

          <ChartCard
            span={6}
            title="Time to close"
            sub={`From upload to final outcome · median ${minutes(medianClose)} · the limit is 2 hours`}
            table={{ head: ["Closed after", "Invitations"], rows: binCounts.map((b) => [b.label, b.n]), numeric: [false, true] }}
          >
            {v.closeMins.length ? <Columns columns={closeColumns} series={[{ key: "n", label: "Invitations", color: "var(--seq-2)" }]} height={220} /> : <EmptyMsg />}
          </ChartCard>

          <ChartCard
            span={4}
            title="Emails sent by type"
            sub={`${fmtInt(totalEmails)} emails${failedEmails ? ` · ${fmtInt(failedEmails)} failed` : " · none failed"}`}
            table={{ head: ["Email", "Sent"], rows: emailRows.map((r) => [r.label, r.value]), numeric: [false, true] }}
          >
            <HBars rows={emailRows} total={totalEmails} />
          </ChartCard>

          <ChartCard
            span={4}
            title="Why creators were escalated"
            sub="Requests the brief doesn't cover go to the manager"
            table={{ head: ["Reason", "Escalations"], rows: escalationRows.map((r) => [r.label, r.value]), numeric: [false, true] }}
          >
            {escalationRows.length ? <HBars rows={escalationRows} total={v.outcomes.ESCALATED} /> : <EmptyMsg>No escalations in this range.</EmptyMsg>}
          </ChartCard>

          <ChartCard
            span={4}
            title="Escalation decisions"
            sub={approvedFees ? `${fmtInr(approvedFees)} approved by managers` : "What managers decided in the app"}
            table={{ head: ["Decision", "Escalations"], rows: decisionRows.map((r) => [r.label, r.value]), numeric: [false, true] }}
          >
            {escalated.length ? <HBars rows={decisionRows} total={escalated.length} /> : <EmptyMsg>No escalations in this range.</EmptyMsg>}
          </ChartCard>
        </div>

        <section className="panel">
          <div className="row-between">
            <h2 style={{ margin: 0 }} id="all-runs">All runs</h2>
            <div className="seg" role="group" aria-label="Run status">
              {["ALL", "RUNNING", "COMPLETE", "REJECTED"].map((f) => (
                <button key={f} aria-pressed={statusFilter === f} onClick={() => setStatusFilter(f)}>
                  {f === "ALL" ? "All" : f.charAt(0) + f.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
          </div>
          {shownRuns.length === 0 ? (
            <p className="muted small">{v.runs.length === 0 ? "No runs yet. Upload a workbook to start one." : "No runs match this filter."}</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Started</th>
                    <th>File</th>
                    <th>Status</th>
                    <th style={{ minWidth: 180 }}>Outcomes</th>
                    <th className="num">Invites</th>
                    <th className="num">Confirmed</th>
                    <th className="num">Declined</th>
                    <th className="num">No resp.</th>
                    <th className="num">Escalated</th>
                    <th className="num">Agreed</th>
                  </tr>
                </thead>
                <tbody>
                  {shownRuns.map((r) => {
                    const rejected = r.status === "REJECTED";
                    const cell = (n: number) => (rejected ? "-" : fmtInt(n));
                    const parts = [
                      { key: "CONFIRMED", n: r.confirmed },
                      { key: "ESCALATED", n: r.escalated },
                      { key: "NO_RESPONSE", n: r.no_response },
                      { key: "DECLINED", n: r.declined },
                      { key: "OPEN", n: r.open },
                    ].filter((p) => p.n > 0);
                    return (
                      <tr key={r.id}>
                        <td className="nowrap">
                          <Link href={`/runs/${r.id}`}>{longDate(r.created_at)}</Link>
                        </td>
                        <td>{r.source_filename ?? "workbook"}</td>
                        <td>
                          <span className={`pill pill-${r.status.toLowerCase()}`}>{r.status.replace(/_/g, " ")}</span>
                        </td>
                        <td>
                          {rejected ? (
                            <span className="muted tiny">File rejected, nobody contacted</span>
                          ) : (
                            <div className="segbar" title={parts.map((p) => `${p.key.replace("_", " ").toLowerCase()} ${p.n}`).join(", ")}>
                              {parts.map((p) => (
                                <span key={p.key} style={{ flex: p.n, background: COLOR[p.key] }} />
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="num">{cell(r.invitations)}</td>
                        <td className="num">{cell(r.confirmed)}</td>
                        <td className="num">{cell(r.declined)}</td>
                        <td className="num">{cell(r.no_response)}</td>
                        <td className="num">{cell(r.escalated)}</td>
                        <td className="num nowrap">{rejected ? "-" : fmtInr(r.agreed_total)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <Rubric />
      </div>
    </div>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning." : h < 17 ? "Good afternoon." : "Good evening.";
}

function Kpi({ label, value, sub, spark, color }: { label: string; value: string; sub?: string; spark?: number[]; color?: string }) {
  return (
    <div className="kpi">
      <span className="kpi-l">{label}</span>
      <span className="kpi-v">{value}</span>
      {sub && <span className="kpi-sub">{sub}</span>}
      {spark && spark.length > 1 ? <Sparkline values={spark} color={color} /> : <div style={{ height: 30 }} />}
    </div>
  );
}

function EmptyMsg({ children = "No invitations in this range yet." }: { children?: React.ReactNode }) {
  return <div className="chart-empty">{children}</div>;
}
