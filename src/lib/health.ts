import { config } from "./config";
import { llmProvider } from "./language/llm";
import { testRecipient } from "./mail/sender";

export const APP_VERSION = "0.1.0";

export function healthReport(now: Date = new Date()) {
  return {
    ok: !config.mailConfigError,
    error: config.mailConfigError ?? undefined,
    service: "glowleaf-creator-outreach",
    version: APP_VERSION,
    time: now.toISOString(),
    mail_mode: config.dryRun ? "DRY_RUN" : testRecipient() ? "TEST_DELIVERY" : "LIVE",
    mail_provider: config.mailProvider,
    sender_name: config.senderName,
    inbound: { reply_domain: Boolean(process.env.REPLY_DOMAIN), webhook_signed: Boolean(process.env.RESEND_WEBHOOK_SECRET) },
    configured: {
      database: config.hasDatabase,
      classifier: config.hasAnthropic || config.hasGemini,
      llm: llmProvider() ?? "none",
      mail: config.mailProvider !== "log",
      gmail: config.hasGmail,
      google_oauth: config.hasGoogleOAuth,
      resend: config.hasResend,
    },
  };
}
