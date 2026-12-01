"use client";

import { useCallback, useEffect, useState } from "react";

interface Status {
  provider: string;
  mode: string;
  google_oauth_configured: boolean;
  admin_secret_configured: boolean;
  redirect_uri: string;
  account: { email: string; connected_at: string; last_error: string | null; last_error_at: string | null } | null;
  app_password_fallback: boolean;
  error: string | null;
}

interface Check {
  ok: boolean;
  method?: string;
  account?: string;
  smtp?: string;
  imap?: string;
  error?: string;
  note?: string;
  message?: string;
}

/** Connect the Gmail account the app sends from (Google OAuth), test the sign-in, or disconnect it. */
export function MailSettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [secret, setSecret] = useState("");
  const [hint, setHint] = useState("");
  const [check, setCheck] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/mail/status", { cache: "no-store" });
    setStatus(await r.json());
  }, []);

  useEffect(() => {
    load();
    const p = new URLSearchParams(window.location.search);
    if (p.get("connected")) setNotice({ kind: "ok", text: `Connected ${p.get("connected")}. Run "Test sign-in" to check sending and reading.` });
    if (p.get("error")) setNotice({ kind: "bad", text: p.get("error")! });
    if (p.get("connected") || p.get("error")) window.history.replaceState(null, "", "/settings/mail");
  }, [load]);

  async function runCheck() {
    setBusy(true);
    setCheck(null);
    try {
      const r = await fetch("/api/mail/check", { headers: { "x-admin-secret": secret }, cache: "no-store" });
      setCheck(await r.json());
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!confirm("Disconnect this Gmail account? The app will stop sending and reading email until an account is connected again.")) return;
    setBusy(true);
    try {
      const r = await fetch("/api/auth/google/disconnect", { method: "POST", headers: { "x-admin-secret": secret } });
      const b = await r.json();
      setNotice(r.ok ? { kind: "ok", text: "Disconnected. Google access was revoked." } : { kind: "bad", text: b.message ?? "Could not disconnect." });
      setCheck(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (!status) return <p className="muted">Loading…</p>;
  const acct = status.account;

  return (
    <>
      <section className="panel">
        <h1 className="run-title">Email account</h1>
        <p className="muted small">
          The app sends every invitation, counter and summary from one Gmail or Google Workspace account and reads creators&apos; replies from the same
          inbox. You sign in with Google once; the app keeps only an encrypted token, never your password.
        </p>
        {notice && <p className={`alert ${notice.kind === "ok" ? "alert-ok" : "alert-bad"} small`}>{notice.text}</p>}

        <div className="mail-state">
          <div>
            <div className="tiny muted">Sending from</div>
            <div className="mail-account">{acct ? acct.email : status.app_password_fallback ? "App-password account (GMAIL_USER)" : "Not connected"}</div>
            {acct && <div className="tiny muted">Connected {new Date(acct.connected_at).toLocaleString("en-IN")}</div>}
          </div>
          <span className={`pill pill-lg ${acct && !acct.last_error ? "pill-confirmed" : "pill-escalated"}`}>
            {acct ? (acct.last_error ? "Needs reconnecting" : "Connected") : "Not connected"}
          </span>
        </div>
        {acct?.last_error && <p className="alert alert-bad small">{acct.last_error}</p>}
        {status.error && <p className="alert alert-bad small">{status.error}</p>}
      </section>

      {!status.google_oauth_configured ? (
        <section className="panel">
          <h2>Set up Google sign-in (once)</h2>
          <ol className="setup-steps small">
            <li>
              In <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">Google Cloud › APIs &amp; Services › Credentials</a>,
              create an <strong>OAuth client ID</strong> of type <strong>Web application</strong>.
            </li>
            <li>
              Add this <strong>Authorised redirect URI</strong>: <code className="copy">{status.redirect_uri}</code>
            </li>
            <li>
              On the <strong>OAuth consent screen</strong>, add the scope <code>https://mail.google.com/</code>, and either choose <strong>Internal</strong> (Workspace)
              or publish the app (<strong>In production</strong>), so the connection does not expire after 7 days.
            </li>
            <li>
              In Vercel, add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> (Sensitive){status.admin_secret_configured ? "" : <> and an <code>ADMIN_SECRET</code> of your choice</>}, then redeploy.
            </li>
          </ol>
        </section>
      ) : (
        <section className="panel">
          <h2>{acct ? "Change or test the account" : "Connect Gmail"}</h2>
          {!status.admin_secret_configured && (
            <p className="alert alert-warn small">
              Add an <code>ADMIN_SECRET</code> in Vercel first; it protects this page because the app has no login.
            </p>
          )}
          <form method="post" action="/api/auth/google/start" className="mail-form">
            <label className="small">
              Admin secret
              <input className="sim-input" type="password" name="secret" autoComplete="off" required value={secret} onChange={(e) => setSecret(e.target.value)} />
            </label>
            <label className="small">
              Email to connect <span className="muted">(optional, pre-selects the account on Google&apos;s screen)</span>
              <input className="sim-input" type="email" name="login_hint" placeholder="outreach@yourbrand.com" value={hint} onChange={(e) => setHint(e.target.value)} />
            </label>
            <div className="mail-actions">
              <button className="btn" type="submit" disabled={!secret}>
                {acct ? "Connect a different account" : "Connect Gmail with Google"}
              </button>
              {acct && (
                <>
                  <button className="btn btn-ghost" type="button" disabled={!secret || busy} onClick={runCheck}>
                    {busy ? "Checking…" : "Test sign-in"}
                  </button>
                  <button className="btn btn-ghost" type="button" disabled={!secret || busy} onClick={disconnect}>
                    Disconnect
                  </button>
                </>
              )}
            </div>
          </form>
          {check && (
            <div className={`alert ${check.ok ? "alert-ok" : "alert-bad"} small`}>
              {check.message ?? check.error ?? check.note ?? (
                <>
                  <div>
                    <strong>Sending (SMTP):</strong> {check.smtp}
                  </div>
                  <div>
                    <strong>Reading replies (IMAP):</strong> {check.imap}
                  </div>
                  {check.ok && <div className="muted">Signed in as {check.account} with {check.method === "oauth" ? "Google OAuth" : "an app password"}. Nothing was sent.</div>}
                </>
              )}
            </div>
          )}
          <p className="tiny muted" style={{ marginTop: 12 }}>
            Google asks for permission to read, compose and send email: the app needs it to send from this account over SMTP and to read creators&apos;
            replies over IMAP. Redirect URI registered in Google Cloud: <code>{status.redirect_uri}</code>
          </p>
        </section>
      )}
    </>
  );
}
