import { json } from "@/lib/api/http";
import { adminSecret } from "@/lib/api/admin";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/mail/status — what the mail settings page shows: the provider, whether Google OAuth is configured, which
 * address is connected (the From address creators see anyway), and the redirect URI to register in Google Cloud.
 * No tokens or secrets.
 */
export async function GET(req: Request) {
  const { redirectUri, connectedGoogleAccount } = await import("@/lib/mail/google-oauth");
  let account = null;
  let dbError: string | null = null;
  if (config.hasGoogleOAuth) {
    try {
      account = await connectedGoogleAccount();
    } catch (e) {
      dbError = (e as Error).message;
    }
  }
  return json(200, {
    provider: config.mailProvider,
    mode: config.mailMode,
    google_oauth_configured: config.hasGoogleOAuth,
    admin_secret_configured: Boolean(adminSecret()),
    redirect_uri: redirectUri(new URL(req.url).origin),
    account,
    app_password_fallback: !config.hasGoogleOAuth && Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD),
    error: dbError,
  });
}
