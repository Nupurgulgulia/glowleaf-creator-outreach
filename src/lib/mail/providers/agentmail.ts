/**
 * AgentMail provider (https://docs.agentmail.to). One AgentMail inbox sends and receives over its REST API:
 *   - send:      POST /v0/inboxes/{inbox}/messages/send   (our [INV-x] subject, text + html, threading headers)
 *   - inbound:   GET  /v0/inboxes/{inbox}/messages?labels=unread, then GET each message for its body
 *   - processed: PATCH /v0/inboxes/{inbox}/messages/{id}  add "read" + "glowleaf-processed", remove "unread"
 * AgentMail assigns the real Message-ID; it is returned as `wireMessageId` and recorded, so a creator's reply
 * (In-Reply-To / References) matches the email it answers.
 * Config: AGENTMAIL_API_KEY (secret) and AGENTMAIL_INBOX (the inbox address, e.g. name@agentmail.to).
 */
import type { InboundEmail, MailProvider, OutboundEmail, ProviderResult } from "../provider";

const API = "https://api.agentmail.to/v0";

/** Overridable in tests. */
export const agentmailRuntime = { fetch: (...a: Parameters<typeof fetch>) => fetch(...a) };

const clean = (v: string | undefined) => (v ?? "").trim().replace(/^["']|["']$/g, "").trim();

export function agentmailCreds(): { key: string; inbox: string } {
  const key = clean(process.env.AGENTMAIL_API_KEY);
  const inbox = clean(process.env.AGENTMAIL_INBOX);
  if (!key || !inbox) throw new Error("AGENTMAIL_API_KEY and AGENTMAIL_INBOX must be set for the AgentMail provider.");
  return { key, inbox };
}

async function call<T>(method: string, path: string, body?: unknown, timeoutMs = 20_000): Promise<{ status: number; data: T | null; text: string }> {
  const { key } = agentmailCreds();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await agentmailRuntime.fetch(`${API}${path}`, {
      method,
      signal: ctrl.signal,
      headers: { authorization: `Bearer ${key}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: T | null = null;
    try {
      data = text ? (JSON.parse(text) as T) : null;
    } catch {
      data = null;
    }
    return { status: res.status, data, text };
  } finally {
    clearTimeout(timer);
  }
}

const inboxPath = () => `/inboxes/${encodeURIComponent(agentmailCreds().inbox)}`;

/** A readable error from an AgentMail response, without the key. */
function apiError(status: number, text: string): string {
  let msg = text.replace(/\s+/g, " ").slice(0, 300);
  try {
    const j = JSON.parse(text) as { message?: string; name?: string; error?: string };
    msg = [j.name, j.message ?? j.error].filter(Boolean).join(": ") || msg;
  } catch {
    /* keep the raw text */
  }
  const hint =
    status === 401 || status === 403
      ? " — AgentMail refused the API key (check AGENTMAIL_API_KEY), or this inbox/recipient is not allowed on the current plan."
      : status === 404
        ? " — inbox not found (check AGENTMAIL_INBOX is the full inbox address)."
        : status === 429
          ? " — AgentMail rate or daily sending limit reached."
          : "";
  return `AgentMail HTTP ${status}: ${msg}${hint}`;
}

/** "Name <a@b.c>" or "a@b.c" -> "a@b.c" */
const bareAddress = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim();
const displayName = (s: string) => s.match(/^\s*"?([^"<]+?)"?\s*</)?.[1]?.trim() || null;

interface MessageItem {
  message_id: string;
  thread_id?: string;
  labels?: string[];
  timestamp?: string;
  from?: string;
  to?: string[];
  subject?: string;
  in_reply_to?: string;
  references?: string[];
  headers?: Record<string, string>;
  text?: string;
  html?: string;
  extracted_text?: string;
}

/** Logs in with the key and reads the inbox, without sending anything. */
export async function checkAgentmail(): Promise<{ inbox_domain: string; api: string }> {
  const { inbox } = agentmailCreds();
  const r = await call<{ inbox_id?: string }>("GET", inboxPath());
  return { inbox_domain: inbox.split("@")[1] ?? "(not a full address)", api: r.status === 200 ? "ok" : apiError(r.status, r.text) };
}

export function agentmailProvider(): MailProvider {
  return {
    name: "agentmail",

    async send(m: OutboundEmail): Promise<ProviderResult> {
      const headers: Record<string, string> = { ...(m.headers ?? {}) };
      if (m.inReplyTo) headers["In-Reply-To"] = m.inReplyTo;
      if (m.references?.length) headers["References"] = m.references.join(" ");
      try {
        const r = await call<{ message_id?: string; thread_id?: string }>("POST", `${inboxPath()}/messages/send`, {
          to: [m.to],
          subject: m.subject,
          text: m.text,
          ...(m.html ? { html: m.html } : {}),
          ...(m.replyTo ? { reply_to: m.replyTo } : {}),
          ...(Object.keys(headers).length ? { headers } : {}),
          labels: ["glowleaf"],
        });
        if (r.status >= 200 && r.status < 300 && r.data?.message_id) {
          const id = r.data.message_id;
          return { ok: true, providerId: id, wireMessageId: /^<.+>$/.test(id) ? id : `<${id}>` };
        }
        // 429 and 5xx are worth retrying; other 4xx (bad address, plan limits) are not.
        return { ok: false, providerId: "", error: apiError(r.status, r.text), retryable: r.status === 429 || r.status >= 500 };
      } catch (e) {
        return { ok: false, providerId: "", error: `AgentMail request failed: ${(e as Error).message}`, retryable: true };
      }
    },

    async fetchNew(limit = 25): Promise<InboundEmail[]> {
      const { inbox } = agentmailCreds();
      const list = await call<{ messages?: MessageItem[] }>("GET", `${inboxPath()}/messages?labels=unread&limit=${Math.min(limit * 2, 100)}`);
      if (list.status !== 200) throw new Error(apiError(list.status, list.text));
      // Only mail that arrived from someone else (not our own sent copies), oldest first.
      const items = (list.data?.messages ?? [])
        .filter((x) => !(x.labels ?? []).includes("sent") && bareAddress(x.from ?? "").toLowerCase() !== inbox.toLowerCase())
        .sort((a, b) => String(a.timestamp ?? "").localeCompare(String(b.timestamp ?? "")))
        .slice(0, limit);
      const out: InboundEmail[] = [];
      for (const item of items) {
        const full = await call<MessageItem>("GET", `${inboxPath()}/messages/${encodeURIComponent(item.message_id)}`);
        if (full.status !== 200 || !full.data) throw new Error(apiError(full.status, full.text));
        const msg = full.data;
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(msg.headers ?? {})) headers[k.toLowerCase()] = String(v);
        const from = msg.from ?? item.from ?? "";
        out.push({
          uid: msg.message_id,
          messageId: msg.message_id,
          inReplyTo: msg.in_reply_to ?? null,
          references: msg.references ?? [],
          from: bareAddress(from),
          fromName: displayName(from),
          to: (msg.to ?? []).map(bareAddress),
          subject: msg.subject ?? "",
          // Full text: the reply cleaner strips quoted history itself, so nothing the creator wrote is lost.
          text: msg.text ?? msg.extracted_text ?? "",
          html: msg.html ?? null,
          headers,
          raw: JSON.stringify(msg).slice(0, 200_000),
          date: msg.timestamp ?? null,
        });
      }
      return out;
    },

    async markProcessed(uids: string[]) {
      for (const id of uids) {
        const r = await call("PATCH", `${inboxPath()}/messages/${encodeURIComponent(id)}`, { add_labels: ["read", "glowleaf-processed"], remove_labels: ["unread"] });
        if (r.status >= 300) throw new Error(apiError(r.status, r.text));
      }
    },
  };
}
