/**
 * Every wait is configurable per run so tests can squeeze two hours into seconds.
 * Defaults leave a 15-minute margin before the 2-hour promise.
 */
export interface Timing {
  reminder_after_s: number; // silence after the invitation before the one reminder
  final_after_s: number; // silence after the reminder (or a counter / clarification) before closing
  hard_stop_s: number; // after upload, anything still open is closed
}

export const RUN_DEADLINE_S = 2 * 60 * 60;

export const DEFAULT_TIMING: Timing = {
  reminder_after_s: 40 * 60,
  final_after_s: 40 * 60,
  hard_stop_s: 105 * 60,
};

export type TimingResult = { ok: true; timing: Timing } | { ok: false; message: string };

export function resolveTiming(input: Record<string, unknown> | null | undefined): TimingResult {
  const t: Timing = { ...DEFAULT_TIMING };
  if (!input) return { ok: true, timing: t };
  for (const key of Object.keys(DEFAULT_TIMING) as (keyof Timing)[]) {
    const v = input[key];
    if (v === undefined || v === null) continue;
    const n = typeof v === "string" ? Number(v) : v;
    if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) {
      return { ok: false, message: `timing.${key} must be a positive number of seconds.` };
    }
    t[key] = n;
  }
  // The hard stop can never be later than the 2-hour promise (minus a minute for the summary).
  t.hard_stop_s = Math.min(t.hard_stop_s, RUN_DEADLINE_S - 60);
  return { ok: true, timing: t };
}
