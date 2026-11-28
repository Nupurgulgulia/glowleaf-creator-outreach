import { config } from "./config";

export const APP_VERSION = "0.1.0";

export function healthReport(now: Date = new Date()) {
  return {
    ok: true,
    service: "glowleaf-creator-outreach",
    version: APP_VERSION,
    time: now.toISOString(),
    mail_mode: config.dryRun ? "DRY_RUN" : "LIVE",
    configured: {
      database: config.hasDatabase,
      classifier: config.hasAnthropic,
      mail: config.hasResend,
    },
  };
}
