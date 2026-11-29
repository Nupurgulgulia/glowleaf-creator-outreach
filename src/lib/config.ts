/** Central place for env-driven settings. Read lazily so tests can override process.env. */
function flag(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  return ["1", "true", "yes", "on"].includes(v.trim().toLowerCase());
}

/** Public base URL of the app, for links in emails. APP_URL wins; on Vercel the production domain is used. */
export function appUrl(): string | null {
  const explicit = process.env.APP_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return vercel ? `https://${vercel}` : null;
}

export const config = {
  get dryRun() {
    return flag("DRY_RUN", true);
  },
  get confirmBelowStandardAtAsk() {
    return flag("CONFIRM_BELOW_STANDARD_AT_ASK", true);
  },
  get holdNoteEnabled() {
    return flag("HOLD_NOTE_ENABLED", true);
  },
  get hasDatabase() {
    return Boolean(process.env.DATABASE_URL);
  },
  get hasAnthropic() {
    return Boolean(process.env.ANTHROPIC_API_KEY);
  },
  get hasResend() {
    return Boolean(process.env.RESEND_API_KEY);
  },
};
