/**
 * The Gmail address the app sends from: the account connected with Google OAuth (stored in the database), or
 * GMAIL_USER when an app password is used instead. Cached for a minute so every email doesn't hit the database.
 */
import { config } from "@/lib/config";

const TTL_MS = 60_000;
let cache: { email: string | null; at: number } | null = null;

const envAddress = () => (process.env.GMAIL_USER ?? "").trim().replace(/^["']|["']$/g, "").trim().toLowerCase() || null;

/** The last known address (synchronous; call loadGmailAddress first). */
export function gmailAddress(): string | null {
  return cache?.email ?? envAddress();
}

export async function loadGmailAddress(): Promise<string | null> {
  if (!config.hasGoogleOAuth) return envAddress();
  if (cache && Date.now() - cache.at < TTL_MS) return cache.email;
  try {
    const { connectedGoogleAccount } = await import("./google-oauth");
    cache = { email: (await connectedGoogleAccount())?.email ?? envAddress(), at: Date.now() };
  } catch {
    cache = { email: envAddress(), at: Date.now() };
  }
  return cache.email;
}

/** After connecting or disconnecting, so the next email uses the new account at once. */
export function resetGmailAddress() {
  cache = null;
}
