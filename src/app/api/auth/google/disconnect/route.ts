import { json, jsonError } from "@/lib/api/http";
import { adminFromHeaders } from "@/lib/api/admin";
import { getDb } from "@/lib/db/client";
import { logEvent } from "@/lib/audit";
import { disconnectGoogle } from "@/lib/mail/google-oauth";
import { resetGmailAddress } from "@/lib/mail/identity";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** POST /api/auth/google/disconnect (header x-admin-secret) — forgets the Gmail account and revokes its token. */
export async function POST(req: Request) {
  if (!adminFromHeaders(req)) return jsonError(401, "UNAUTHORISED", "The admin secret is wrong.");
  try {
    await disconnectGoogle();
    resetGmailAddress();
    const db = await getDb();
    await db.tx((q) => logEvent(q, null, null, "MAIL_ACCOUNT_DISCONNECTED", { provider: "gmail" }));
    return json(200, { disconnected: true });
  } catch (e) {
    return jsonError(503, "DISCONNECT_FAILED", (e as Error).message);
  }
}
