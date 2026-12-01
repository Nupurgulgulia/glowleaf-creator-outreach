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

export type MailProviderName = "gmail" | "resend" | "log";

export const config = {
  /**
   * Which mail provider sends and receives. MAIL_PROVIDER wins; otherwise Gmail when Google OAuth (GOOGLE_CLIENT_ID +
   * GOOGLE_CLIENT_SECRET) or an app password is configured, then Resend.
   */
  get mailProvider(): MailProviderName {
    const v = process.env.MAIL_PROVIDER?.trim().toLowerCase();
    if (v === "gmail" || v === "resend" || v === "log") return v;
    if (this.hasGoogleOAuth) return "gmail";
    if (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) return "gmail";
    if (process.env.RESEND_API_KEY) return "resend";
    return "log";
  },
  /** live: really send. log_only: record every email, send nothing (MAIL_MODE wins; legacy DRY_RUN is honoured). */
  get mailMode(): "live" | "log_only" {
    const v = process.env.MAIL_MODE?.trim().toLowerCase();
    if (v === "live") return "live";
    if (v === "log_only") return "log_only";
    return flag("DRY_RUN", true) ? "log_only" : "live";
  },
  /** True when nothing would really be sent (log-only mode, or no provider credentials). */
  get dryRun() {
    return this.mailMode === "log_only" || this.mailProvider === "log";
  },
  get isProduction() {
    return process.env.VERCEL_ENV === "production" || process.env.APP_ENV === "production";
  },
  /** Production must really send email unless ALLOW_LOG_ONLY=true. */
  get mailConfigError(): string | null {
    if (!this.isProduction || flag("ALLOW_LOG_ONLY", false)) return null;
    if (this.mailMode === "log_only") return "MAIL_MODE is log_only in production; set MAIL_MODE=live (or ALLOW_LOG_ONLY=true).";
    if (this.mailProvider === "log") return "No mail provider is configured in production; set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, then connect Gmail at /settings/mail.";
    return null;
  },
  get senderName() {
    return process.env.SENDER_NAME?.trim() || "Team Glowleaf";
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
  get hasGemini() {
    return Boolean(process.env.GEMINI_API_KEY || process.env.gemini_api_key || process.env.GOOGLE_API_KEY);
  },
  get hasResend() {
    return Boolean(process.env.RESEND_API_KEY);
  },
  /** Google OAuth client for "Connect Gmail" (the token itself is stored, encrypted, in the database). */
  get hasGoogleOAuth() {
    return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
  },
  /** Providers with an inbox the app reads replies from. */
  get pollsInbox() {
    return this.mailProvider === "gmail" && !this.dryRun;
  },
  get hasGmail() {
    return this.hasGoogleOAuth || Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
  },
};
