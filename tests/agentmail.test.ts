/**
 * AgentMail provider against a fake AgentMail API: provider selection, sending to the real roster address with our
 * [INV-x] subject, recording the Message-ID AgentMail assigns, reading an unread reply that answers it, the counter
 * going back in the same thread, the reply labelled processed, and readable errors.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { POST as UPLOAD } from "@/app/api/runs/route";
import { getDb, useFreshTestDb } from "@/lib/db/client";
import { config } from "@/lib/config";
import { mailRuntime } from "@/lib/mail/sender";
import { pollInbox } from "@/lib/inbound/poll";
import { agentmailRuntime, checkAgentmail } from "@/lib/mail/providers/agentmail";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "./helpers/workbook";

const ENV = ["DRY_RUN", "MAIL_MODE", "MAIL_PROVIDER", "GMAIL_USER", "GMAIL_APP_PASSWORD", "RESEND_API_KEY", "MAIL_TEST_RECIPIENT", "AGENTMAIL_API_KEY", "AGENTMAIL_INBOX", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "gemini_api_key", "LLM_PROVIDER"];
const saved: Record<string, string | undefined> = {};
const realFetch = agentmailRuntime.fetch;
const INBOX = "glowleaf-test@agentmail.to";

interface Stored {
  message_id: string;
  labels: string[];
  from: string;
  to: string[];
  subject: string;
  text: string;
  in_reply_to?: string;
  references?: string[];
  timestamp: string;
  headers?: Record<string, string>;
}
let store: Stored[];
let calls: { method: string; path: string; body: Record<string, unknown> | null; auth: string | null }[];
let failSendWith: number | null;
let n = 0;

const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(async () => {
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.MAIL_MODE = "live";
  process.env.AGENTMAIL_API_KEY = "am_test_key";
  process.env.AGENTMAIL_INBOX = ` ${INBOX} `; // stray spaces from a paste are trimmed
  process.env.GMAIL_USER = "someone@gmail.com"; // AgentMail wins over Gmail when both are set
  process.env.GMAIL_APP_PASSWORD = "x";
  mailRuntime.sleep = async () => {};
  store = [];
  calls = [];
  failSendWith = null;
  agentmailRuntime.fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v0/, "");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    const method = init?.method ?? "GET";
    calls.push({ method, path: path + url.search, body, auth: new Headers(init?.headers).get("authorization") });
    const base = `/inboxes/${encodeURIComponent(INBOX)}`;
    if (method === "GET" && path === base) return res(200, { inbox_id: INBOX });
    if (method === "POST" && path === `${base}/messages/send`) {
      if (failSendWith) return res(failSendWith, { name: "ForbiddenError", message: "Recipient not allowed on this plan" });
      const id = `<am-${++n}@agentmail.to>`;
      store.push({ message_id: id, labels: ["sent"], from: `Team Glowleaf <${INBOX}>`, to: body!.to as string[], subject: String(body!.subject), text: String(body!.text), headers: body!.headers as Record<string, string>, timestamp: new Date().toISOString() });
      return res(200, { message_id: id, thread_id: `t-${n}` });
    }
    if (method === "GET" && path === `${base}/messages`) {
      const label = url.searchParams.get("labels");
      return res(200, { count: store.length, messages: store.filter((m) => !label || m.labels.includes(label)).map(({ text: _t, ...item }) => item) });
    }
    const one = path.match(new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/messages/(.+)$`));
    if (one) {
      const m = store.find((x) => x.message_id === decodeURIComponent(one[1]));
      if (!m) return res(404, { name: "NotFoundError", message: "Message not found" });
      if (method === "GET") return res(200, m);
      if (method === "PATCH") {
        m.labels = [...m.labels.filter((l) => !((body!.remove_labels as string[]) ?? []).includes(l)), ...((body!.add_labels as string[]) ?? [])];
        return res(200, { message_id: m.message_id, labels: m.labels });
      }
    }
    return res(404, { name: "NotFoundError", message: `no route ${method} ${path}` });
  };
  await useFreshTestDb();
});
afterEach(() => {
  agentmailRuntime.fetch = realFetch;
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function upload() {
  const bytes = makeWorkbook({
    Creators: [CREATOR_HEADER, ["C1", "Riya Kapoor", "riya@realmail.in", "Skincare", 10000, 14000]],
    Invitations: [INVITE_HEADER, ["INV-001", "C1", "Glow Serum Launch", "1 Reel", "2026-12-15", "boss@realmail.in"]],
  });
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], "am.xlsx"));
  const r = await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }));
  expect(r.status).toBe(201);
  return (await r.json()).run_id as string;
}

describe("AgentMail provider", () => {
  it("is chosen when its key and inbox are set, and polls its inbox", () => {
    expect(config.mailProvider).toBe("agentmail");
    expect(config.pollsInbox).toBe(true);
    process.env.MAIL_PROVIDER = "gmail";
    expect(config.mailProvider).toBe("gmail");
  });

  it("sends to the roster address, records AgentMail's Message-ID, reads the reply in that thread and answers in it", async () => {
    const runId = await upload();
    const send = calls.find((c) => c.method === "POST")!;
    expect(send.auth).toBe("Bearer am_test_key");
    expect(send.body).toMatchObject({ to: ["riya@realmail.in"], subject: "[INV-001] Collaboration invite: Glow Serum Launch" });
    expect(String(send.body!.html)).toContain("<html");

    const db = await getDb();
    const invite = (await db.query<{ rfc_message_id: string; status: string }>(`SELECT rfc_message_id, status FROM messages WHERE run_id = $1 AND kind = 'INVITE'`, [runId])).rows[0];
    expect(invite).toEqual({ rfc_message_id: "<am-1@agentmail.to>", status: "SENT" });

    // The creator replies to that email; it arrives unread in the AgentMail inbox.
    store.push({
      message_id: "<reply-1@realmail.in>",
      labels: ["received", "unread"],
      from: "Riya Kapoor <riya@realmail.in>",
      to: [INBOX],
      subject: "Re: [INV-001] Collaboration invite: Glow Serum Launch",
      text: "I charge 18,000 for this.\n\nOn Mon, Team Glowleaf wrote:\n> Fee: INR 10,000",
      in_reply_to: "<am-1@agentmail.to>",
      references: ["<am-1@agentmail.to>"],
      timestamp: new Date().toISOString(),
    });
    const r = await pollInbox(db);
    expect(r.errors).toBe(0);

    const counter = store.find((m) => m.labels.includes("sent") && /^\[INV-001\] /.test(m.subject) && m.text.includes("14,000"));
    expect(counter, "counter sent").toBeTruthy();
    expect(counter!.to).toEqual(["riya@realmail.in"]);
    expect(counter!.headers?.["In-Reply-To"]).toBe("<reply-1@realmail.in>");
    expect(counter!.headers?.["References"]).toContain("<am-1@agentmail.to>");

    const reply = store.find((m) => m.message_id === "<reply-1@realmail.in>")!;
    expect(reply.labels).toEqual(expect.arrayContaining(["read", "glowleaf-processed"]));
    expect(reply.labels).not.toContain("unread");

    // Polling again changes nothing (the reply is no longer unread; our own sent copies are skipped).
    const before = store.length;
    await pollInbox(db);
    expect(store.length).toBe(before);
  });

  it("a refused send is reported in plain words and not retried, and the invitation escalates", async () => {
    failSendWith = 403;
    const runId = await upload();
    const db = await getDb();
    const row = (await db.query<{ status: string; error: string }>(`SELECT status, error FROM messages WHERE run_id = $1 AND kind = 'INVITE'`, [runId])).rows[0];
    expect(row.status).toBe("FAILED");
    expect(row.error).toMatch(/AgentMail HTTP 403: ForbiddenError: Recipient not allowed on this plan/);
    expect(calls.filter((c) => c.method === "POST" && c.path.endsWith("/messages/send") && (c.body?.to as string[])[0] === "riya@realmail.in")).toHaveLength(1);
  });

  it("checks the key without sending anything", async () => {
    expect(await checkAgentmail()).toEqual({ inbox_domain: "agentmail.to", api: "ok" });
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });
});
