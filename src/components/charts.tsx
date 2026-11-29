"use client";

/**
 * Small SVG chart kit for the dashboard. Follows the dataviz method: thin marks with 4px rounded data ends,
 * 2px surface gaps between touching marks, hairline grid, a legend whenever there are two or more series,
 * selective direct labels, a hover tooltip on every mark, and a table view on every chart card.
 * Text always uses text tokens; colour only ever sits on marks and swatches.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";

/* ---------- shared ---------- */

export interface Series {
  key: string;
  label: string;
  color: string;
}

export const OUTCOME_SERIES: Series[] = [
  { key: "CONFIRMED", label: "Confirmed", color: "var(--o-confirmed)" },
  { key: "ESCALATED", label: "Escalated", color: "var(--o-escalated)" },
  { key: "NO_RESPONSE", label: "No response", color: "var(--o-no_response)" },
  { key: "DECLINED", label: "Declined", color: "var(--o-declined)" },
  { key: "OPEN", label: "Still open", color: "var(--o-open)" },
];

export const fmtInt = (n: number) => n.toLocaleString("en-IN");
export const fmtInr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
export const fmtInrCompact = (n: number) =>
  n >= 1e7 ? `₹${(n / 1e7).toFixed(1).replace(/\.0$/, "")}Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1).replace(/\.0$/, "")}L` : n >= 1e3 ? `₹${(n / 1e3).toFixed(1).replace(/\.0$/, "")}K` : `₹${n}`;
export const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "-");

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    setW(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Clean axis ticks: 0..max in 3-5 round steps. */
function ticks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

/** A bar/column path with a 4px rounded data end and a square baseline end. */
function barPath(x: number, y: number, w: number, h: number, dir: "up" | "right", r = 4): string {
  if (w <= 0 || h <= 0) return "";
  if (dir === "up") {
    const rr = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
  }
  const rr = Math.min(r, h / 2, w);
  return `M${x},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h - rr}Q${x + w},${y + h} ${x + w - rr},${y + h}H${x}Z`;
}

/* ---------- tooltip ---------- */

export interface TipRow {
  color?: string;
  line?: boolean;
  label: string;
  value: string;
}
export interface TipState {
  x: number;
  y: number;
  title: string;
  rows: TipRow[];
  note?: string;
}

function Tooltip({ tip, width }: { tip: TipState | null; width: number }) {
  if (!tip) return null;
  const left = Math.min(Math.max(tip.x + 12, 0), Math.max(width - 230, 0));
  return (
    <div className="tooltip" style={{ left, top: Math.max(tip.y - 10, 0) }} role="status">
      <div className="tooltip-title">{tip.title}</div>
      {tip.rows.map((r, i) => (
        <div key={i} className="tooltip-row">
          {r.color ? <span className={r.line ? "swatch-line" : "swatch"} style={{ background: r.color }} /> : <span />}
          <span>{r.label}</span>
          <strong>{r.value}</strong>
        </div>
      ))}
      {tip.note && <div className="tiny muted" style={{ marginTop: 4 }}>{tip.note}</div>}
    </div>
  );
}

/** Shorten a label so it fits in the given pixel width (about 6.4px per character at 11.5px). */
function fit(label: string, px: number): string {
  const n = Math.max(Math.floor((px - 10) / 6.4), 4);
  return label.length > n ? label.slice(0, n - 1) + "…" : label;
}

function relPos(e: React.PointerEvent | React.FocusEvent, host: HTMLElement | null): { x: number; y: number } {
  const box = host?.getBoundingClientRect();
  if (!box) return { x: 0, y: 0 };
  if ("clientX" in e) return { x: e.clientX - box.left, y: e.clientY - box.top };
  const t = (e.target as Element).getBoundingClientRect();
  return { x: t.left - box.left + t.width / 2, y: t.top - box.top };
}

export function Legend({ series, values }: { series: Series[]; values?: Record<string, string> }) {
  return (
    <div className="legend">
      {series.map((s) => (
        <span key={s.key} className="legend-item">
          <span className="swatch" style={{ background: s.color }} />
          {s.label}
          {values?.[s.key] !== undefined && <strong style={{ color: "var(--text)" }}>{values[s.key]}</strong>}
        </span>
      ))}
    </div>
  );
}

/* ---------- chart card with a table view ---------- */

export interface TableSpec {
  head: string[];
  rows: (string | number)[][];
  numeric?: boolean[];
}

export function ChartCard({
  title,
  sub,
  span = 6,
  table,
  children,
  action,
}: {
  title: string;
  sub?: string;
  span?: 4 | 6 | 8 | 12;
  table?: TableSpec;
  children: ReactNode;
  action?: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={`chart-card span-${span}`} aria-label={title}>
      <div className="chart-card-head">
        <div>
          <h2>{title}</h2>
          {sub && <div className="chart-sub">{sub}</div>}
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {action}
          {table && (
            <button className="view-toggle" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
              {asTable ? "Chart" : "Table"}
            </button>
          )}
        </div>
      </div>
      {asTable && table ? (
        <div className="table-wrap" style={{ maxHeight: 340, overflowY: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                {table.head.map((h, i) => (
                  <th key={h} className={table.numeric?.[i] ? "num" : undefined}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} className={table.numeric?.[j] ? "num" : undefined}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart-body">{children}</div>
      )}
    </section>
  );
}

export function Empty({ children = "No data in this range yet." }: { children?: ReactNode }) {
  return <div className="chart-empty">{children}</div>;
}

/* ---------- segmented bar: one whole split into parts ---------- */

export function SegmentedBar({ parts, tall = false, unit = "invitations" }: { parts: (Series & { value: number })[]; tall?: boolean; unit?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<TipState | null>(null);
  const total = parts.reduce((a, p) => a + p.value, 0);
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div ref={ref} style={{ position: "relative" }} onPointerLeave={() => setTip(null)}>
      <div className={`segbar ${tall ? "segbar-tall" : ""}`} role="img" aria-label={shown.map((p) => `${p.label} ${p.value}`).join(", ")}>
        {shown.map((p) => (
          <span
            key={p.key}
            tabIndex={0}
            style={{ flex: p.value, background: p.color }}
            onPointerMove={(e) => setTip({ ...relPos(e, ref.current), title: p.label, rows: [{ color: p.color, label: unit, value: `${fmtInt(p.value)} · ${pct(p.value, total)}` }] })}
            onFocus={(e) => setTip({ ...relPos(e, ref.current), title: p.label, rows: [{ color: p.color, label: unit, value: `${fmtInt(p.value)} · ${pct(p.value, total)}` }] })}
            onBlur={() => setTip(null)}
          />
        ))}
      </div>
      <Legend series={parts} values={Object.fromEntries(parts.map((p) => [p.key, `${fmtInt(p.value)} (${pct(p.value, total)})`]))} />
      <Tooltip tip={tip} width={width} />
    </div>
  );
}

/* ---------- stacked (or single) columns ---------- */

export interface Column {
  key: string;
  label: string;
  title?: string;
  values: Record<string, number>;
  note?: string;
  onClick?: () => void;
}

export function Columns({
  columns,
  series,
  height = 240,
  format = fmtInt,
  showTotals = true,
}: {
  columns: Column[];
  series: Series[];
  height?: number;
  format?: (n: number) => string;
  showTotals?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<TipState | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  if (!columns.length) return <Empty />;

  const padL = 40, padR = 8, padT = 18, padB = 34;
  const innerW = Math.max(width - padL - padR, 10);
  const innerH = height - padT - padB;
  const totals = columns.map((c) => series.reduce((a, s) => a + (c.values[s.key] ?? 0), 0));
  const t = ticks(Math.max(...totals, 1));
  const top = t[t.length - 1];
  const band = innerW / columns.length;
  const barW = Math.min(24, Math.max(band * 0.6, 4));
  const y = (v: number) => padT + innerH - (v / top) * innerH;
  const labelEvery = Math.max(1, Math.ceil(columns.length / Math.max(Math.floor(innerW / 64), 1)));

  const show = (c: Column, i: number, e: React.PointerEvent | React.FocusEvent) => {
    setHot(c.key);
    setTip({
      ...relPos(e, ref.current),
      title: c.title ?? c.label,
      rows: [
        ...series.filter((s) => (c.values[s.key] ?? 0) > 0 || series.length === 1).map((s) => ({ color: s.color, label: s.label, value: format(c.values[s.key] ?? 0) })),
        ...(series.length > 1 ? [{ label: "Total", value: format(totals[i]) }] : []),
      ],
      note: c.note,
    });
  };

  return (
    <div ref={ref} style={{ position: "relative" }} onPointerLeave={() => { setTip(null); setHot(null); }}>
      {width > 0 && (
        <svg width={width} height={height} className={hot ? "dim" : undefined} role="img" aria-label="Column chart">
          {t.map((v) => (
            <g key={v}>
              <line className={v === 0 ? "baseline" : "gridline"} x1={padL} x2={width - padR} y1={y(v)} y2={y(v)} />
              <text className="axis-text" x={padL - 8} y={y(v) + 4} textAnchor="end">
                {format === fmtInt ? fmtInt(v) : fmtInrCompact(v)}
              </text>
            </g>
          ))}
          {columns.map((c, i) => {
            const cx = padL + band * i + band / 2;
            const x = cx - barW / 2;
            let acc = 0;
            const segs = series
              .map((s) => ({ s, v: c.values[s.key] ?? 0 }))
              .filter((d) => d.v > 0);
            return (
              <g key={c.key}>
                {segs.map((d, j) => {
                  const y0 = y(acc);
                  acc += d.v;
                  const y1 = y(acc);
                  const last = j === segs.length - 1;
                  const h = Math.max(y0 - y1 - (j > 0 ? 2 : 0), 1);
                  return last ? (
                    <path key={d.s.key} className={`mark ${hot === c.key ? "hot" : ""}`} d={barPath(x, y1, barW, h, "up")} fill={d.s.color} />
                  ) : (
                    <rect key={d.s.key} className={`mark ${hot === c.key ? "hot" : ""}`} x={x} y={y1 + (j > 0 ? 0 : 0)} width={barW} height={Math.max(y0 - y1 - (j > 0 ? 2 : 0), 1)} fill={d.s.color} />
                  );
                })}
                {showTotals && totals[i] > 0 && (columns.length <= 16 || hot === c.key) && (
                  <text className="label-text" x={cx} y={y(totals[i]) - 6} textAnchor="middle">
                    {format === fmtInt ? fmtInt(totals[i]) : fmtInrCompact(totals[i])}
                  </text>
                )}
                {i % labelEvery === 0 && (
                  <text className="axis-text" x={cx} y={height - padB + 16} textAnchor="middle">
                    {c.label}
                  </text>
                )}
                <rect
                  x={padL + band * i}
                  y={padT}
                  width={band}
                  height={innerH}
                  fill="transparent"
                  tabIndex={0}
                  style={{ cursor: c.onClick ? "pointer" : "default", outline: "none" }}
                  onPointerMove={(e) => show(c, i, e)}
                  onFocus={(e) => show(c, i, e)}
                  onBlur={() => { setTip(null); setHot(null); }}
                  onClick={c.onClick}
                >
                  <title>{c.title ?? c.label}</title>
                </rect>
              </g>
            );
          })}
        </svg>
      )}
      {series.length > 1 && <Legend series={series} />}
      <Tooltip tip={tip} width={width} />
    </div>
  );
}

/* ---------- horizontal bars (single series or per-row colour) ---------- */

export interface HBarRow {
  key: string;
  label: string;
  value: number;
  color?: string;
  hint?: string;
  tag?: string;
}

export function HBars({ rows, format = fmtInt, color = "var(--seq-2)", total }: { rows: HBarRow[]; format?: (n: number) => string; color?: string; total?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<TipState | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  if (!rows.length || rows.every((r) => r.value === 0)) return <Empty />;

  const rowH = 30, barH = 14;
  const labelW = Math.min(Math.max(...rows.map((r) => r.label.length)) * 7 + 12, Math.max(width * 0.42, 90));
  const valueW = 72;
  const innerW = Math.max(width - labelW - valueW, 20);
  const max = Math.max(...rows.map((r) => r.value), 1);
  const height = rows.length * rowH + 4;

  const show = (r: HBarRow, e: React.PointerEvent | React.FocusEvent) => {
    setHot(r.key);
    setTip({
      ...relPos(e, ref.current),
      title: r.label,
      rows: [{ color: r.color ?? color, label: r.tag ?? "Count", value: format(r.value) + (total ? ` · ${pct(r.value, total)}` : "") }],
      note: r.hint,
    });
  };

  return (
    <div ref={ref} style={{ position: "relative" }} onPointerLeave={() => { setTip(null); setHot(null); }}>
      {width > 0 && (
        <svg width={width} height={height} className={hot ? "dim" : undefined} role="img" aria-label="Bar chart">
          <line className="baseline" x1={labelW} x2={labelW} y1={0} y2={height} />
          {rows.map((r, i) => {
            const yMid = i * rowH + rowH / 2;
            const w = (r.value / max) * innerW;
            return (
              <g key={r.key}>
                <text className="label-text" x={labelW - 8} y={yMid + 4} textAnchor="end">
                  {fit(r.label, labelW)}
                </text>
                {r.value > 0 && <path className={`mark ${hot === r.key ? "hot" : ""}`} d={barPath(labelW, yMid - barH / 2, Math.max(w, 3), barH, "right")} fill={r.color ?? color} />}
                <text className="label-strong" x={labelW + Math.max(w, 3) + 6} y={yMid + 4}>
                  {format(r.value)}
                  {total ? <tspan className="axis-text"> {pct(r.value, total)}</tspan> : null}
                </text>
                <rect
                  x={0}
                  y={i * rowH}
                  width={width}
                  height={rowH}
                  fill="transparent"
                  tabIndex={0}
                  style={{ outline: "none" }}
                  onPointerMove={(e) => show(r, e)}
                  onFocus={(e) => show(r, e)}
                  onBlur={() => { setTip(null); setHot(null); }}
                />
              </g>
            );
          })}
        </svg>
      )}
      <Tooltip tip={tip} width={width} />
    </div>
  );
}

/* ---------- line + area with a crosshair ---------- */

export interface LinePoint {
  key: string;
  label: string;
  title?: string;
  value: number;
  extra?: TipRow[];
}

export function LineArea({ points, height = 220, format = fmtInt, color = "var(--seq-2)", name = "Value" }: { points: LinePoint[]; height?: number; format?: (n: number) => string; color?: string; name?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [idx, setIdx] = useState<number | null>(null);
  const [tip, setTip] = useState<TipState | null>(null);
  if (points.length < 2) return <Empty>Needs at least two runs in this range.</Empty>;

  const padL = 48, padR = 14, padT = 16, padB = 30;
  const innerW = Math.max(width - padL - padR, 10);
  const innerH = height - padT - padB;
  const t = ticks(Math.max(...points.map((p) => p.value), 1));
  const top = t[t.length - 1];
  const x = (i: number) => padL + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => padT + innerH - (v / top) * innerH;
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.value)}`).join("");
  const area = `${line}L${x(points.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  const last = points.length - 1;
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(Math.floor(innerW / 70), 1)));
  const compact = format !== fmtInt;

  const move = (e: React.PointerEvent) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const px = e.clientX - box.left;
    const i = Math.round(((px - padL) / innerW) * (points.length - 1));
    const k = Math.min(Math.max(i, 0), last);
    setIdx(k);
    const p = points[k];
    setTip({ x: x(k), y: y(p.value), title: p.title ?? p.label, rows: [{ color, line: true, label: name, value: format(p.value) }, ...(p.extra ?? [])] });
  };

  return (
    <div ref={ref} style={{ position: "relative" }} onPointerLeave={() => { setIdx(null); setTip(null); }}>
      {width > 0 && (
        <svg width={width} height={height} onPointerMove={move} role="img" aria-label={`${name} over time`}>
          {t.map((v) => (
            <g key={v}>
              <line className={v === 0 ? "baseline" : "gridline"} x1={padL} x2={width - padR} y1={y(v)} y2={y(v)} />
              <text className="axis-text" x={padL - 8} y={y(v) + 4} textAnchor="end">
                {compact ? fmtInrCompact(v) : fmtInt(v)}
              </text>
            </g>
          ))}
          <path d={area} fill={color} opacity={0.1} />
          <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {points.map((p, i) =>
            i % labelEvery === 0 || i === last ? (
              <text key={p.key} className="axis-text" x={x(i)} y={height - 8} textAnchor={i === 0 ? "start" : i === last ? "end" : "middle"}>
                {p.label}
              </text>
            ) : null,
          )}
          <circle cx={x(last)} cy={y(points[last].value)} r={4.5} fill={color} stroke="var(--surface)" strokeWidth={2} />
          <text className="label-strong" x={x(last) - 8} y={y(points[last].value) - 10} textAnchor="end">
            {format(points[last].value)}
          </text>
          {idx !== null && (
            <g>
              <line x1={x(idx)} x2={x(idx)} y1={padT} y2={padT + innerH} stroke="var(--axis)" strokeWidth={1} />
              <circle cx={x(idx)} cy={y(points[idx].value)} r={5} fill={color} stroke="var(--surface)" strokeWidth={2} />
            </g>
          )}
        </svg>
      )}
      <Tooltip tip={tip} width={width} />
    </div>
  );
}

/* ---------- fee range dot plot: standard -> max track, dot at the agreed fee ---------- */

export interface FeeRow {
  key: string;
  label: string;
  sub?: string;
  standard: number;
  max: number;
  agreed: number;
}

export function FeeRanges({ rows }: { rows: FeeRow[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<TipState | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  if (!rows.length) return <Empty>No confirmed creators in this range yet.</Empty>;

  const rowH = 28;
  const labelW = Math.min(Math.max(...rows.map((r) => r.label.length)) * 7 + 12, Math.max(width * 0.36, 90));
  const padR = 16;
  const innerW = Math.max(width - labelW - padR, 20);
  const lo = Math.min(...rows.map((r) => Math.min(r.standard, r.agreed)));
  const hi = Math.max(...rows.map((r) => r.max));
  const t = ticks(hi);
  const min0 = Math.max(0, Math.floor(lo / (t[1] || 1)) * (t[1] || 1) - (t[1] || 0));
  const top = t[t.length - 1];
  const x = (v: number) => labelW + ((v - min0) / (top - min0 || 1)) * innerW;
  const height = rows.length * rowH + 26;

  const show = (r: FeeRow, e: React.PointerEvent | React.FocusEvent) => {
    setHot(r.key);
    setTip({
      ...relPos(e, ref.current),
      title: `${r.label}${r.sub ? ` · ${r.sub}` : ""}`,
      rows: [
        { color: "var(--o-confirmed)", label: "Agreed", value: fmtInr(r.agreed) },
        { color: "var(--seq-1)", label: "Standard", value: fmtInr(r.standard) },
        { color: "var(--seq-3)", label: "Max", value: fmtInr(r.max) },
        { label: "Under max by", value: fmtInr(r.max - r.agreed) },
      ],
    });
  };

  return (
    <div ref={ref} style={{ position: "relative" }} onPointerLeave={() => { setTip(null); setHot(null); }}>
      {width > 0 && (
        <svg width={width} height={height} className={hot ? "dim" : undefined} role="img" aria-label="Agreed fee within the standard to max range">
          {t.filter((v) => v >= min0).map((v) => (
            <g key={v}>
              <line className="gridline" x1={x(v)} x2={x(v)} y1={0} y2={height - 22} />
              <text className="axis-text" x={x(v)} y={height - 6} textAnchor="middle">
                {fmtInrCompact(v)}
              </text>
            </g>
          ))}
          {rows.map((r, i) => {
            const yMid = i * rowH + rowH / 2;
            return (
              <g key={r.key} className={`mark ${hot === r.key ? "hot" : ""}`}>
                <text className="label-text" x={labelW - 10} y={yMid + 4} textAnchor="end">
                  {fit(r.label, labelW)}
                </text>
                <line x1={x(r.standard)} x2={x(r.max)} y1={yMid} y2={yMid} stroke="var(--seq-1)" strokeWidth={6} strokeLinecap="round" opacity={0.55} />
                <circle cx={x(r.standard)} cy={yMid} r={3} fill="var(--seq-1)" />
                <circle cx={x(r.max)} cy={yMid} r={3} fill="var(--seq-3)" />
                <circle cx={x(r.agreed)} cy={yMid} r={5.5} fill="var(--o-confirmed)" stroke="var(--surface)" strokeWidth={2} />
                <rect x={0} y={i * rowH} width={width} height={rowH} fill="transparent" tabIndex={0} style={{ outline: "none" }} onPointerMove={(e) => show(r, e)} onFocus={(e) => show(r, e)} onBlur={() => { setTip(null); setHot(null); }} />
              </g>
            );
          })}
        </svg>
      )}
      <div className="legend">
        <span className="legend-item"><span className="swatch" style={{ background: "var(--o-confirmed)", borderRadius: "50%" }} />Agreed fee</span>
        <span className="legend-item"><span className="swatch-line" style={{ background: "var(--seq-1)", height: 6, opacity: 0.55 }} />Standard → max range</span>
      </div>
      <Tooltip tip={tip} width={width} />
    </div>
  );
}

/* ---------- sparkline for KPI tiles ---------- */

export function Sparkline({ values, color = "var(--seq-2)", height = 30 }: { values: number[]; color?: string; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  if (values.length < 2) return <div ref={ref} style={{ height }} />;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const x = (i: number) => 2 + (i / (values.length - 1)) * (width - 6);
  const y = (v: number) => 2 + (1 - (v - min) / (max - min || 1)) * (height - 6);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join("");
  return (
    <div ref={ref} style={{ height }} aria-hidden>
      {width > 0 && (
        <svg width={width} height={height}>
          <path d={`${d}L${x(values.length - 1)},${height}L${x(0)},${height}Z`} fill={color} opacity={0.1} />
          <path d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={3} fill={color} />
        </svg>
      )}
    </div>
  );
}
