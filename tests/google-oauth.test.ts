/**
 * "Connect Gmail" with Google OAuth against a fake Google token endpoint: the consent URL, the admin-secret and state
 * checks, the code exchange, the encrypted refresh token, access-token refresh and caching, a revoked token, the
 * connected address used as From and Reply-To, and disconnecting.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { POST as START } from "@/app/api/auth/google/start/route";
import { GET as CALLBACK } from "@/app/api/auth/google/callback/route";
import { POST as DISCONNECT } from "@/app/api/auth/google/disconnect/route";
import { GET as STATUS } from "@/app/api/mail/status/route";
import { getDb, useFreshTestDb } from "@/lib/db/client";
import { config } from "@/lib/config";
import { decrypt, encrypt, googleAccessToken, googleRuntime, resetGoogleTokenCache } from "@/lib/mail/google-oauth";
import { resetGmailAddress } from "@/lib/mail/identity";
import { gmailAuth } from "@/lib/mail/providers/gmail";
import { fromAddress, getProvider, providerOverride } from "@/lib/mail/provider";
import { replyToFor } from "@/lib/mail/outbox";

const ENV = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "TOKEN_ENCRYPTION_KEY", "ADMIN_SECRET", "EVAL_SECRET", "APP_URL", "MAIL_PROVIDER", "GMAIL_USER", "GMAIL_APP_PASSWORD", "RESEND_API_KEY", "MAIL_MODE", "DRY_RUN"];
const saved: Record<string, string | undefined> = {};
const realFetch = googleRuntime.fetch;
const APP = "https://glowleaf.example";
let tokenCalls: URLSearchParams[];
let revoked: string[];
let refreshResult: "ok" | "invalid_grant";
let issued = 0;

const idToken = (email: string) => `x.${Buffer.from(JSON.stringify({ email, email_verified: true })).toString("base64url")}.y`;

beforeEach(async () => {
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.GOOGLE_CLIENT_ID = "client-123.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "shh-client-secret";
  process.env.ADMIN_SECRET = "admin-pw";
  process.env.APP_URL = APP;
  process.env.MAIL_MODE = "live";
  tokenCalls = [];
  revoked = [];
  refreshResult = "ok";
  issued = 0;
  resetGoogleTokenCache();
  resetGmailAddress();
  googleRuntime.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://oauth2.googleapis.com/revoke")) {
      revoked.push(new URL(url).searchParams.get("token")!);
      return new Response("{}", { status: 200 });
    }
    const p = new URLSearchParams(String(init?.body));
    tokenCalls.push(p);
    if (p.get("grant_type") === "authorization_code") {
      if (p.get("code") !== "good-code") return new Response(JSON.stringify({ error: "invalid_grant", error_description: "Bad code" }), { status: 400 });
      return new Response(JSON.stringify({ access_token: `at-${++issued}`, refresh_token: "rt-secret-1", expires_in: 3600, scope: "https://mail.google.com/ openid https://www.googleapis.com/auth/userinfo.email", id_token: idToken("Outreach@Brand.com") }), { status: 200 });
    }
    if (refreshResult === "invalid_grant") return new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), { status: 400 });
    return new Response(JSON.stringify({ access_token: `at-${++issued}`, expires_in: 3600 }), { status: 200 });
  };
  await useFreshTestDb();
});
afterEach(() => {
  googleRuntime.fetch = realFetch;
  providerOverride.current = null;
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const start = (form: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(form)) fd.append(k, v);
  return START(new Request(`${APP}/api/auth/google/start`, { method: "POST", body: fd }));
};
const callback = (qs: string, cookie?: string) =>
  CALLBACK(new NextRequest(`${APP}/api/auth/google/callback?${qs}`, { headers: cookie ? { cookie: `g_oauth_state=${cookie}` } : {} }));

async function connect() {
  const res = await start({ secret: "admin-pw", login_hint: "outreach@brand.com" });
  const state = new URL(res.headers.get("location")!).searchParams.get("state")!;
  return callback(`code=good-code&state=${state}`, state);
}

describe("Connect Gmail with Google OAuth", () => {
  it("makes Gmail the provider once the OAuth client is configured", () => {
    expect(config.mailProvider).toBe("gmail");
    expect(config.hasGmail).toBe(true);
    expect(config.pollsInbox).toBe(true);
  });

  it("refuses a wrong admin secret and never shows Google's screen", async () => {
    const res = await start({ secret: "nope" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/settings/mail?error=");
  });

  it("sends the manager to Google's consent screen with the Gmail scope, offline access and a state cookie", async () => {
    const res = await start({ secret: "admin-pw", login_hint: "outreach@brand.com" });
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(loc.searchParams.get("scope")).toBe("https://mail.google.com/ openid email");
    expect(loc.searchParams.get("access_type")).toBe("offline");
    expect(loc.searchParams.get("prompt")).toBe("consent");
    expect(loc.searchParams.get("redirect_uri")).toBe(`${APP}/api/auth/google/callback`);
    expect(loc.searchParams.get("login_hint")).toBe("outreach@brand.com");
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toContain(`g_oauth_state=${loc.searchParams.get("state")}`);
    expect(cookie).toMatch(/HttpOnly/i);
  });

  it("rejects a callback whose state does not match (CSRF) and stores nothing", async () => {
    const res = await callback("code=good-code&state=forged", "different");
    expect(res.headers.get("location")).toContain("error=");
    expect(tokenCalls).toHaveLength(0);
    expect((await (await getDb()).query(`SELECT 1 FROM mail_accounts`)).rows).toHaveLength(0);
  });

  it("stores the refresh token encrypted, and the connected address becomes From and Reply-To", async () => {
    const res = await connect();
    expect(res.headers.get("location")).toBe(`${APP}/settings/mail?connected=outreach%40brand.com`);

    const row = (await (await getDb()).query<{ email: string; refresh_token_enc: string }>(`SELECT email, refresh_token_enc FROM mail_accounts`)).rows[0];
    expect(row.email).toBe("outreach@brand.com");
    expect(row.refresh_token_enc).not.toContain("rt-secret-1");
    expect(decrypt(row.refresh_token_enc)).toBe("rt-secret-1");

    await getProvider();
    expect(fromAddress()).toBe(`"Team Glowleaf" <outreach@brand.com>`);
    expect(await replyToFor("abcdef12-0000", "INV-001")).toBe("outreach+INV-001.abcdef12@brand.com");

    const auth = await gmailAuth();
    expect(auth).toEqual({ method: "oauth", user: "outreach@brand.com", accessToken: "at-1" });

    const status = await (await STATUS(new Request(`${APP}/api/mail/status`))).json();
    expect(status).toMatchObject({ provider: "gmail", google_oauth_configured: true, account: { email: "outreach@brand.com", last_error: null } });
    expect(JSON.stringify(status)).not.toMatch(/rt-secret|at-1|shh-client/);
  });

  it("refreshes the access token when it expires and reuses it until then", async () => {
    await connect();
    resetGoogleTokenCache();
    const a = await googleAccessToken();
    const b = await googleAccessToken();
    expect(a.accessToken).toBe("at-2");
    expect(b.accessToken).toBe("at-2");
    expect(tokenCalls.filter((p) => p.get("grant_type") === "refresh_token")).toHaveLength(1);
    expect(tokenCalls.find((p) => p.get("grant_type") === "refresh_token")!.get("refresh_token")).toBe("rt-secret-1");
  });

  it("a revoked connection is reported in plain words, recorded for the settings page, and sends stop without retrying", async () => {
    await connect();
    resetGoogleTokenCache();
    refreshResult = "invalid_grant";
    await expect(googleAccessToken()).rejects.toThrow(/invalid_grant.*Reconnect Gmail at \/settings\/mail/);
    const status = await (await STATUS(new Request(`${APP}/api/mail/status`))).json();
    expect(status.account.last_error).toMatch(/Reconnect Gmail/);

    const { gmailProvider } = await import("@/lib/mail/providers/gmail");
    const r = await gmailProvider().send({ from: "x", to: "riya@realmail.in", subject: "[INV-001] x", text: "x", messageId: "<m@x>", idempotencyKey: "k" });
    expect(r).toMatchObject({ ok: false, retryable: false });
    expect(r.error).toMatch(/Reconnect Gmail/);
  });

  it("without a connection, sending explains how to connect", async () => {
    await expect(gmailAuth()).rejects.toThrow(/Gmail is not connected yet. Open \/settings\/mail/);
  });

  it("disconnect needs the admin secret, revokes the token at Google and forgets the account", async () => {
    await connect();
    expect((await DISCONNECT(new Request(`${APP}/api/auth/google/disconnect`, { method: "POST", headers: { "x-admin-secret": "bad" } }))).status).toBe(401);
    const res = await DISCONNECT(new Request(`${APP}/api/auth/google/disconnect`, { method: "POST", headers: { "x-admin-secret": "admin-pw" } }));
    expect(res.status).toBe(200);
    expect(revoked).toEqual(["rt-secret-1"]);
    expect((await (await getDb()).query(`SELECT 1 FROM mail_accounts`)).rows).toHaveLength(0);
  });

  it("encryption is authenticated: a tampered token is refused", () => {
    const blob = encrypt("secret-value");
    expect(decrypt(blob)).toBe("secret-value");
    const parts = blob.split(".");
    parts[3] = Buffer.from("tampered!").toString("base64url");
    expect(() => decrypt(parts.join("."))).toThrow();
  });
});
