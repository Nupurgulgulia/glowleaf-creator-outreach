import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { isAdminSecret } from "@/lib/api/admin";
import { config } from "@/lib/config";
import { authUrl, redirectUri } from "@/lib/mail/google-oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const back = (req: Request, params: Record<string, string>) =>
  NextResponse.redirect(new URL(`/settings/mail?${new URLSearchParams(params)}`, req.url), 303);

/**
 * POST /api/auth/google/start (form: secret, login_hint?) — begins "Connect Gmail": checks the admin secret, sets a
 * one-time state cookie, and sends the browser to Google's consent screen.
 */
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  if (!isAdminSecret(String(form?.get("secret") ?? ""))) return back(req, { error: "The admin secret is wrong." });
  if (!config.hasGoogleOAuth) return back(req, { error: "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set on the server yet." });

  const state = randomBytes(24).toString("base64url");
  const hint = String(form?.get("login_hint") ?? "").trim();
  const url = authUrl({ state, redirectUri: redirectUri(new URL(req.url).origin), loginHint: hint || undefined });
  const res = NextResponse.redirect(url, 303);
  res.cookies.set("g_oauth_state", state, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/auth/google", maxAge: 600 });
  return res;
}
