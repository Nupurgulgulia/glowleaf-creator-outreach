/**
 * Google OAuth for Gmail ("Connect Gmail"). The manager signs in with the Google account the app should send from;
 * the app keeps only the refresh token, encrypted (AES-256-GCM) in the `mail_accounts` table, and turns it into
 * short-lived access tokens for SMTP and IMAP (XOAUTH2, scope https://mail.google.com/). No password is stored.
 *
 * Config: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET from a Google Cloud OAuth client (type "Web application") whose
 * authorised redirect URI is {APP_URL}/api/auth/google/callback. TOKEN_ENCRYPTION_KEY is optional; without it the key is
 * derived from the client secret (rotating the secret then means reconnecting).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { getDb, type Queryable } from "@/lib/db/client";

export const GOOGLE_SCOPES = ["https://mail.google.com/", "openid", "email"];
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/** Overridable in tests. */
export const googleRuntime = { fetch: (...a: Parameters<typeof fetch>) => fetch(...a) };

const clean = (v: string | undefined) => (v ?? "").trim().replace(/^["']|["']$/g, "").trim();

function client() {
  const id = clean(process.env.GOOGLE_CLIENT_ID);
  const secret = clean(process.env.GOOGLE_CLIENT_SECRET);
  if (!id || !secret) throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set to connect Gmail.");
  return { id, secret };
}

/** Where Google sends the manager back. APP_URL when set (stable), else the origin of the current request. */
export function redirectUri(origin: string): string {
  const base = clean(process.env.APP_URL) || origin;
  return `${base.replace(/\/$/, "")}/api/auth/google/callback`;
}

export function authUrl(opts: { state: string; redirectUri: string; loginHint?: string }): string {
  const p = new URLSearchParams({
    client_id: client().id,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline", // we need a refresh token
    prompt: "consent", // always return a refresh token, even on reconnect
    include_granted_scopes: "true",
    state: opts.state,
  });
  if (opts.loginHint) p.set("login_hint", opts.loginHint);
  return `${AUTH_URL}?${p}`;
}

// ---------- encryption at rest ----------

function key(): Buffer {
  const material = clean(process.env.TOKEN_ENCRYPTION_KEY) || client().secret;
  return createHash("sha256").update(`glowleaf-mail-token|${material}`).digest();
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

export function decrypt(blob: string): string {
  const [v, iv, tag, data] = blob.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("Stored Gmail token is unreadable; reconnect Gmail.");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

// ---------- token endpoint ----------

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  id_token?: string;
  error?: string;
  error_description?: string;
}

async function tokenCall(params: Record<string, string>): Promise<TokenResponse> {
  const { id, secret } = client();
  const res = await googleRuntime.fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, ...params }).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || body.error) {
    throw new GoogleAuthError(body.error ?? `HTTP ${res.status}`, body.error_description ?? "");
  }
  return body;
}

export class GoogleAuthError extends Error {
  constructor(
    public code: string,
    detail: string,
  ) {
    super(`Google refused the request: ${code}${detail ? ` (${detail})` : ""}${hint(code)}`);
  }
}

function hint(code: string): string {
  if (code === "invalid_grant") return " — the connection was revoked or expired (Google expires tokens after 7 days while the OAuth app is in Testing). Reconnect Gmail at /settings/mail.";
  if (code === "invalid_client") return " — check GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.";
  if (code === "redirect_uri_mismatch") return " — add the redirect URI shown at /settings/mail to the OAuth client in Google Cloud.";
  return "";
}

/** Reads the email address from Google's id_token (received directly from Google over TLS). */
function emailFromIdToken(idToken: string | undefined): { email: string; verified: boolean } | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8")) as { email?: string; email_verified?: boolean };
    return payload.email ? { email: payload.email.toLowerCase(), verified: payload.email_verified !== false } : null;
  } catch {
    return null;
  }
}

// ---------- the connected account ----------

export interface ConnectedAccount {
  email: string;
  scope: string | null;
  connected_at: string;
  last_error: string | null;
  last_error_at: string | null;
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

export async function connectedGoogleAccount(q?: Queryable): Promise<ConnectedAccount | null> {
  const db = q ?? (await getDb());
  const r = (await db.query<Record<string, unknown>>(`SELECT email, scope, connected_at, last_error, last_error_at FROM mail_accounts WHERE provider = 'google'`)).rows[0];
  if (!r) return null;
  return { email: String(r.email), scope: (r.scope as string) ?? null, connected_at: iso(r.connected_at)!, last_error: (r.last_error as string) ?? null, last_error_at: iso(r.last_error_at) };
}

/** Finishes "Connect Gmail": swaps the code for tokens, checks the scope, stores the refresh token encrypted. */
export async function completeConnection(code: string, redirect: string): Promise<{ email: string }> {
  const t = await tokenCall({ code, grant_type: "authorization_code", redirect_uri: redirect });
  if (!t.refresh_token) throw new Error("Google did not return a refresh token. Remove the app's access at myaccount.google.com/permissions and connect again.");
  if (!(t.scope ?? "").split(" ").includes("https://mail.google.com/")) {
    throw new Error("Gmail access was not granted. Connect again and tick the box that allows reading, composing and sending email.");
  }
  const who = emailFromIdToken(t.id_token);
  if (!who) throw new Error("Google did not say which account was connected (the email scope is missing).");
  const db = await getDb();
  await db.query(
    `INSERT INTO mail_accounts (provider, email, refresh_token_enc, scope, connected_at, last_error, last_error_at)
     VALUES ('google', $1, $2, $3, now(), NULL, NULL)
     ON CONFLICT (provider) DO UPDATE SET email = EXCLUDED.email, refresh_token_enc = EXCLUDED.refresh_token_enc,
       scope = EXCLUDED.scope, connected_at = now(), last_error = NULL, last_error_at = NULL`,
    [who.email, encrypt(t.refresh_token), t.scope ?? null],
  );
  cached = t.access_token ? { email: who.email, token: t.access_token, expires: Date.now() + (t.expires_in ?? 3600) * 1000 } : null;
  return { email: who.email };
}

let cached: { email: string; token: string; expires: number } | null = null;

/** A valid access token for the connected account (refreshed when it is within a minute of expiring). */
export async function googleAccessToken(): Promise<{ email: string; accessToken: string }> {
  const db = await getDb();
  const row = (await db.query<{ email: string; refresh_token_enc: string }>(`SELECT email, refresh_token_enc FROM mail_accounts WHERE provider = 'google'`)).rows[0];
  if (!row) throw new Error("Gmail is not connected yet. Open /settings/mail and click Connect Gmail.");
  if (cached && cached.email === row.email && cached.expires - 60_000 > Date.now()) return { email: cached.email, accessToken: cached.token };
  try {
    const t = await tokenCall({ grant_type: "refresh_token", refresh_token: decrypt(row.refresh_token_enc) });
    cached = { email: row.email, token: t.access_token!, expires: Date.now() + (t.expires_in ?? 3600) * 1000 };
    if (t.refresh_token) await db.query(`UPDATE mail_accounts SET refresh_token_enc = $1 WHERE provider = 'google'`, [encrypt(t.refresh_token)]);
    return { email: row.email, accessToken: cached.token };
  } catch (e) {
    await db.query(`UPDATE mail_accounts SET last_error = $1, last_error_at = now() WHERE provider = 'google'`, [(e as Error).message.slice(0, 500)]).catch(() => undefined);
    throw e;
  }
}

/** Forgets the account and asks Google to revoke the token. */
export async function disconnectGoogle(): Promise<void> {
  const db = await getDb();
  const row = (await db.query<{ refresh_token_enc: string }>(`SELECT refresh_token_enc FROM mail_accounts WHERE provider = 'google'`)).rows[0];
  if (row) {
    try {
      await googleRuntime.fetch(`${REVOKE_URL}?${new URLSearchParams({ token: decrypt(row.refresh_token_enc) })}`, { method: "POST" });
    } catch {
      /* revoking is best effort; the row is deleted either way */
    }
  }
  await db.query(`DELETE FROM mail_accounts WHERE provider = 'google'`);
  cached = null;
}

/** Tests only. */
export function resetGoogleTokenCache() {
  cached = null;
}
