import { json, jsonError } from "@/lib/api/http";
import { adminFromHeaders } from "@/lib/api/admin";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * GET /api/mail/check (header x-admin-secret) — signs in to Gmail SMTP and IMAP with the connected account without
 * sending anything, and reports each result in plain words. Never returns tokens or passwords.
 */
export async function GET(req: Request) {
  if (!adminFromHeaders(req)) return jsonError(401, "UNAUTHORISED", "The admin secret is wrong.");
  if (config.mailProvider !== "gmail") return json(200, { provider: config.mailProvider, mode: config.mailMode, ok: false, note: "Gmail is not the active provider." });
  try {
    const { checkGmail } = await import("@/lib/mail/providers/gmail");
    const r = await checkGmail();
    return json(200, { provider: "gmail", mode: config.mailMode, ...r, ok: r.smtp === "ok" && r.imap === "ok" });
  } catch (e) {
    return json(200, { provider: "gmail", mode: config.mailMode, ok: false, error: (e as Error).message });
  }
}
