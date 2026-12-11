/**
 * Gmail provider: one Gmail or Google Workspace account, signed in with Google OAuth (XOAUTH2 access tokens from the
 * "Connect Gmail" flow) or, as a fallback, an app password (GMAIL_USER + GMAIL_APP_PASSWORD).
 * Send: SMTP over TLS (smtp.gmail.com:465) with nodemailer. We set our own Message-ID, In-Reply-To and References so
 * every conversation stays one thread in the creator's inbox.
 * Receive: IMAP (imap.gmail.com:993) with imapflow. We read UNSEEN messages from the last few days and mark them
 * \Seen once they are processed, so each reply is handled once (the messages table also dedupes by Message-ID).
 */
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject } from "mailparser";
import type { InboundEmail, MailProvider, OutboundEmail, ProviderResult } from "../provider";

const LOOKBACK_DAYS = 3;

/** Removes whitespace and wrapping quotes left over from a copy-paste. */
const clean = (v: string | undefined) => (v ?? "").trim().replace(/^["']|["']$/g, "").trim();

type GmailAuth = { method: "oauth"; user: string; accessToken: string } | { method: "app_password"; user: string; pass: string };

/** How to sign in: the OAuth-connected account when Google OAuth is configured, else the app password. */
export async function gmailAuth(): Promise<GmailAuth> {
  if (process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()) {
    const { googleAccessToken } = await import("../google-oauth");
    const t = await googleAccessToken();
    return { method: "oauth", user: t.email, accessToken: t.accessToken };
  }
  const user = clean(process.env.GMAIL_USER);
  const pass = clean(process.env.GMAIL_APP_PASSWORD).replace(/\s+/g, "");
  if (!user || !pass) throw new Error("Gmail is not set up: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET and connect Gmail at /settings/mail.");
  return { method: "app_password", user, pass };
}

const smtpAuth = (a: GmailAuth) => (a.method === "oauth" ? { type: "OAuth2" as const, user: a.user, accessToken: a.accessToken } : { user: a.user, pass: a.pass });
const imapAuth = (a: GmailAuth) => (a.method === "oauth" ? { user: a.user, accessToken: a.accessToken } : { user: a.user, pass: a.pass });

/**
 * A readable reason for a Gmail SMTP or IMAP failure. imapflow throws a bare "Command failed"; the server's own words
 * are in responseText / serverResponseCode. Never includes the credentials.
 */
export function describeMailError(e: unknown): string {
  const x = e as { message?: string; responseText?: string; serverResponseCode?: string; authenticationFailed?: boolean; code?: string; response?: string; responseCode?: number };
  const parts = [x.message ?? String(e)];
  if (x.serverResponseCode) parts.push(`[${x.serverResponseCode}]`);
  if (x.responseText && x.responseText !== x.message) parts.push(x.responseText);
  if (x.response && x.response !== x.message) parts.push(x.response);
  if (x.code && !parts.join(" ").includes(x.code)) parts.push(`(${x.code})`);
  let text = parts.join(" ").replace(/\s+/g, " ").trim();
  if (x.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials|535|Username and Password not accepted|BadCredentials/i.test(text)) {
    text += process.env.GOOGLE_CLIENT_ID
      ? " — Gmail refused the OAuth sign-in: reconnect Gmail at /settings/mail (the account may have revoked access, or a Workspace admin blocks this app or IMAP/SMTP)."
      : " — Gmail refused the login: check GMAIL_USER is the full address and GMAIL_APP_PASSWORD is a 16-character app password for that same account (2-Step Verification must be on).";
  } else if (/ALERT|Web login required|IMAP access is disabled|\[ALERT\]/i.test(text)) {
    text += " — Gmail wants a browser sign-in or has IMAP turned off for this account.";
  }
  return text.slice(0, 500);
}

async function imapClient() {
  const auth = await gmailAuth();
  return new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: imapAuth(auth), logger: false, socketTimeout: 20_000 });
}

/**
 * Does this message belong to a campaign? Only these are opened, handled and marked read; the rest of the inbox is
 * never read. Matches what the reply matcher can use: an [INV-x] subject tag, a reply in a thread we started (our
 * Message-IDs end in @outreach.glowleaf), our plus-address (name+INV-001.ab12cd34@...), or a bounce.
 */
export function isCampaignMail(h: { subject: string; from: string[]; to: string[]; inReplyTo: string; references: string }): boolean {
  if (/\[INV-[\w-]*\d[\w-]*\]|\bINV-\d{2,}\b/i.test(h.subject)) return true;
  if (/@outreach\.glowleaf>/i.test(`${h.inReplyTo} ${h.references}`)) return true;
  if (h.to.some((a) => /\+inv-[\w-]*\d/i.test(a))) return true;
  if (h.from.some((a) => /^(mailer-daemon|postmaster)@/i.test(a))) return true;
  return /^(delivery status notification|undeliverable|undelivered mail|mail delivery (failed|subsystem)|returned mail|failure notice|address not found)/i.test(h.subject.trim());
}

/** SMTP reply codes 5xx are permanent (bad address, rejected); 4xx and network errors are worth retrying. */
function isRetryable(e: unknown): boolean {
  const code = (e as { responseCode?: number }).responseCode;
  if (typeof code === "number") return code < 500;
  return true;
}

const addrList = (a: AddressObject | AddressObject[] | undefined): string[] =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value.map((v) => (v.address ?? "").toLowerCase())).filter(Boolean);

/** Logs in to SMTP and IMAP without sending anything; reports each result. */
export async function checkGmail(): Promise<{ method: string; account: string; smtp: string; imap: string }> {
  const auth = await gmailAuth();
  const result = { method: auth.method, account: auth.user, smtp: "ok", imap: "ok" };
  const transport = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: smtpAuth(auth) });
  try {
    await transport.verify();
  } catch (e) {
    result.smtp = describeMailError(e);
  } finally {
    transport.close();
  }
  try {
    const client = await imapClient();
    await client.connect();
    await client.logout().catch(() => undefined);
  } catch (e) {
    result.imap = describeMailError(e);
  }
  return result;
}

export function gmailProvider(): MailProvider {
  return {
    name: "gmail",

    async send(m: OutboundEmail): Promise<ProviderResult> {
      let auth: GmailAuth;
      try {
        auth = await gmailAuth();
      } catch (e) {
        // Not connected, or Google refused the token: retrying won't help until someone reconnects. Anything else
        // (a slow database or network) is temporary.
        const error = (e as Error).message;
        const permanent = /not connected|not set up|reconnect Gmail|invalid_grant|invalid_client|unauthorized_client/i.test(error);
        return { ok: false, providerId: "", error, retryable: !permanent };
      }
      const transport = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: smtpAuth(auth) });
      try {
        const info = await transport.sendMail({
          from: m.from,
          to: m.to,
          subject: m.subject,
          text: m.text,
          html: m.html,
          replyTo: m.replyTo,
          messageId: m.messageId,
          inReplyTo: m.inReplyTo,
          references: m.references,
          headers: m.headers,
        });
        return { ok: true, providerId: info.messageId || m.messageId };
      } catch (e) {
        return { ok: false, providerId: "", error: describeMailError(e), retryable: isRetryable(e) };
      } finally {
        transport.close();
      }
    },

    async fetchNew(limit = 25): Promise<InboundEmail[]> {
      const client = await imapClient();
      await client.connect();
      const lock = await client.getMailboxLock("INBOX");
      const out: InboundEmail[] = [];
      try {
        const since = new Date(Date.now() - LOOKBACK_DAYS * 864e5);
        const uids = (await client.search({ seen: false, since }, { uid: true })) || [];
        if (!uids.length) return out;
        // The connected account may be someone's own inbox. Look at headers only (no body, nothing marked read) and
        // keep just the mail that belongs to a campaign; everything else is left exactly as it was.
        const relevant: number[] = [];
        for await (const h of client.fetch(uids.slice(-200).join(","), { uid: true, envelope: true, headers: ["references"] }, { uid: true })) {
          const env = h.envelope;
          const refs = h.headers ? h.headers.toString("utf8") : "";
          if (
            isCampaignMail({
              subject: env?.subject ?? "",
              from: (env?.from ?? []).map((a) => a.address ?? ""),
              to: [...(env?.to ?? []), ...(env?.cc ?? [])].map((a) => a.address ?? ""),
              inReplyTo: env?.inReplyTo ?? "",
              references: refs,
            })
          ) {
            relevant.push(h.uid);
          }
        }
        const take = relevant.slice(0, limit);
        if (!take.length) return out;
        for await (const msg of client.fetch(take.join(","), { uid: true, source: true }, { uid: true })) {
          if (!msg.source) continue;
          const raw = msg.source.toString("utf8");
          const p = await simpleParser(msg.source);
          const headers: Record<string, string> = {};
          for (const [k, v] of p.headers) headers[k.toLowerCase()] = typeof v === "string" ? v : JSON.stringify(v);
          const refs = Array.isArray(p.references) ? p.references : p.references ? [p.references] : [];
          out.push({
            uid: String(msg.uid),
            messageId: p.messageId ?? null,
            inReplyTo: p.inReplyTo ?? null,
            references: refs,
            from: addrList(p.from)[0] ?? "",
            fromName: p.from?.value[0]?.name || null,
            to: addrList(p.to),
            subject: p.subject ?? "",
            text: p.text ?? "",
            html: typeof p.html === "string" ? p.html : null,
            headers,
            raw: raw.slice(0, 200_000),
            date: p.date ? p.date.toISOString() : null,
          });
        }
      } finally {
        lock.release();
        await client.logout().catch(() => undefined);
      }
      return out;
    },

    async markProcessed(uids: string[]) {
      if (!uids.length) return;
      const client = await imapClient();
      await client.connect();
      const lock = await client.getMailboxLock("INBOX");
      try {
        await client.messageFlagsAdd(uids.join(","), ["\\Seen"], { uid: true });
      } finally {
        lock.release();
        await client.logout().catch(() => undefined);
      }
    },
  };
}
