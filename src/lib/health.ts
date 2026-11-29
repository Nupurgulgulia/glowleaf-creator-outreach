import { config } from "./config";

export const APP_VERSION = "0.1.0";

export function healthReport(now: Date = new Date()) {
  return {
    ok: true,
    service: "glowleaf-creator-outreach",
    version: APP_VERSION,
    time: now.toISOString(),
    mail_mode: config.dryRun || !config.hasResend ? "DRY_RUN" : process.env.MAIL_TEST_RECIPIENT ? "TEST_DELIVERY" : "LIVE",
    inbound: { reply_domain: Boolean(process.env.REPLY_DOMAIN), webhook_signed: Boolean(process.env.RESEND_WEBHOOK_SECRET) },
    configured: {
      database: config.hasDatabase,
      classifier: config.hasAnthropic,
      mail: config.hasResend,
    },
  };
}
