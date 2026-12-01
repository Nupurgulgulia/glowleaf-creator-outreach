import { timingSafeEqual } from "node:crypto";
import { json, jsonError } from "@/lib/api/http";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * GET /api/mail/check — checks the active mail provider's login without sending anything (AgentMail: reads the
 * inbox with the API key; Gmail: SMTP and IMAP logins) and reports the result in plain words. Protected by EVAL_SECRET
 * (header x-eval-secret or ?secret=). Never returns keys, passwords or the full address.
 */
export async function GET(req: Request) {
  const secret = process.env.EVAL_SECRET;
  const given = req.headers.get("x-eval-secret") ?? new URL(req.url).searchParams.get("secret") ?? "";
  const ok = Boolean(secret) && given.length === secret!.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret!));
  if (!ok) return jsonError(401, "UNAUTHORISED", "Mail check is disabled or the secret is wrong.");
  try {
    if (config.mailProvider === "agentmail") {
      const { checkAgentmail } = await import("@/lib/mail/providers/agentmail");
      const r = await checkAgentmail();
      return json(200, { provider: "agentmail", mode: config.mailMode, ...r, ok: r.api === "ok" });
    }
    if (config.mailProvider === "gmail") {
      const { checkGmail } = await import("@/lib/mail/providers/gmail");
      const r = await checkGmail();
      return json(200, { provider: "gmail", mode: config.mailMode, ...r, ok: r.smtp === "ok" && r.imap === "ok" });
    }
    return json(200, { provider: config.mailProvider, mode: config.mailMode, note: "This provider has no login to check." });
  } catch (e) {
    return jsonError(503, "MAIL_CHECK_FAILED", (e as Error).message);
  }
}
