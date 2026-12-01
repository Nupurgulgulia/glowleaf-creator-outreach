/**
 * Gmail provider: one dedicated Gmail account with an app password.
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

function creds() {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  if (!user || !pass) throw new Error("GMAIL_USER and GMAIL_APP_PASSWORD must be set for the Gmail provider.");
  return { user, pass };
}

function imapClient() {
  const { user, pass } = creds();
  return new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass }, logger: false, socketTimeout: 20_000 });
}

/** SMTP reply codes 5xx are permanent (bad address, rejected); 4xx and network errors are worth retrying. */
function isRetryable(e: unknown): boolean {
  const code = (e as { responseCode?: number }).responseCode;
  if (typeof code === "number") return code < 500;
  return true;
}

const addrList = (a: AddressObject | AddressObject[] | undefined): string[] =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value.map((v) => (v.address ?? "").toLowerCase())).filter(Boolean);

export function gmailProvider(): MailProvider {
  return {
    name: "gmail",

    async send(m: OutboundEmail): Promise<ProviderResult> {
      const { user, pass } = creds();
      const transport = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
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
        return { ok: false, providerId: "", error: (e as Error).message, retryable: isRetryable(e) };
      } finally {
        transport.close();
      }
    },

    async fetchNew(limit = 25): Promise<InboundEmail[]> {
      const client = imapClient();
      await client.connect();
      const lock = await client.getMailboxLock("INBOX");
      const out: InboundEmail[] = [];
      try {
        const since = new Date(Date.now() - LOOKBACK_DAYS * 864e5);
        const uids = (await client.search({ seen: false, since }, { uid: true })) || [];
        const take = uids.slice(0, limit);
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
      const client = imapClient();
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
