import { timingSafeEqual } from "node:crypto";
import { json, jsonError } from "@/lib/api/http";
import { config } from "@/lib/config";
import { checkGmail } from "@/lib/mail/providers/gmail";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * GET /api/mail/check — logs in to Gmail SMTP and IMAP without sending anything and reports each result in plain
 * words. Protected by EVAL_SECRET (header x-eval-secret or ?secret=). Never returns the address or the password.
 */
export async function GET(req: Request) {
  const secret = process.env.EVAL_SECRET;
  const given = req.headers.get("x-eval-secret") ?? new URL(req.url).searchParams.get("secret") ?? "";
  const ok = Boolean(secret) && given.length === secret!.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret!));
  if (!ok) return jsonError(401, "UNAUTHORISED", "Mail check is disabled or the secret is wrong.");
  if (config.mailProvider !== "gmail") return json(200, { provider: config.mailProvider, note: "Gmail is not the active provider." });
  try {
    const r = await checkGmail();
    return json(200, { provider: "gmail", mode: config.mailMode, ...r, ok: r.smtp === "ok" && r.imap === "ok" });
  } catch (e) {
    return jsonError(503, "MAIL_CHECK_FAILED", (e as Error).message);
  }
}
