import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { logEvent } from "@/lib/audit";
import { completeConnection, redirectUri } from "@/lib/mail/google-oauth";
import { resetGmailAddress } from "@/lib/mail/identity";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function done(req: NextRequest, params: Record<string, string>) {
  const res = NextResponse.redirect(new URL(`/settings/mail?${new URLSearchParams(params)}`, req.url), 303);
  res.cookies.set("g_oauth_state", "", { httpOnly: true, secure: true, sameSite: "lax", path: "/api/auth/google", maxAge: 0 });
  return res;
}

/** GET /api/auth/google/callback — Google sends the manager back here with a one-time code. */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const err = url.searchParams.get("error");
  if (err) return done(req, { error: err === "access_denied" ? "Access was not granted on Google's screen." : `Google returned: ${err}` });

  const state = url.searchParams.get("state") ?? "";
  const expected = req.cookies.get("g_oauth_state")?.value ?? "";
  const same = state.length > 0 && state.length === expected.length && timingSafeEqual(Buffer.from(state), Buffer.from(expected));
  if (!same) return done(req, { error: "This sign-in link expired or was opened in another browser. Start again from this page." });

  const code = url.searchParams.get("code");
  if (!code) return done(req, { error: "Google did not return a code." });
  try {
    const { email } = await completeConnection(code, redirectUri(url.origin));
    resetGmailAddress();
    const db = await getDb();
    await db.tx((q) => logEvent(q, null, null, "MAIL_ACCOUNT_CONNECTED", { provider: "gmail", method: "oauth", email }));
    return done(req, { connected: email });
  } catch (e) {
    return done(req, { error: (e as Error).message.slice(0, 300) });
  }
}
