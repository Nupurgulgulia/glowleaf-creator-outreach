/**
 * v3 mail layer with a fake Gmail provider: real-address sending, PENDING-first idempotent sends, threading,
 * inbox polling and reply matching (thread, plus-address, subject + sender), bounces, unmatched mail, duplicates,
 * poll failures, production guard, and the append-only conversation log.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { POST as UPLOAD } from "@/app/api/runs/route";
import { useFreshTestDb, type Db } from "@/lib/db/client";
import { providerOverride, type InboundEmail, type MailProvider, type OutboundEmail } from "@/lib/mail/provider";
import { deliver } from "@/lib/mail/outbox";
import { pollInbox, isBounce, bounceReason } from "@/lib/inbound/poll";
import { isCampaignMail } from "@/lib/mail/providers/gmail";
import { config } from "@/lib/config";
import { mailRuntime } from "@/lib/mail/sender";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "./helpers/workbook";

const ENV = ["DRY_RUN", "MAIL_MODE", "MAIL_PROVIDER", "GMAIL_USER", "GMAIL_APP_PASSWORD", "RESEND_API_KEY", "MAIL_TEST_RECIPIENT", "VERCEL_ENV", "ALLOW_LOG_ONLY", "ANTHROPIC_API_KEY"];
const saved: Record<string, string | undefined> = {};

let sent: OutboundEmail[];
let inbox: InboundEmail[];
let marked: string[];
let failSend: { times: number; retryable: boolean };
let failFetch = false;
let db: Db;

const fake: MailProvider = {
  name: "gmail",
  async send(m) {
    if (failSend.times > 0) {
      failSend.times--;
      return { ok: false, providerId: "", error: failSend.retryable ? "421 try later" : "550 no such user", retryable: failSend.retryable };
    }
    sent.push(m);
    return { ok: true, providerId: m.messageId };
  },
  async fetchNew() {
    if (failFetch) throw new Error("IMAP connection refused");
    return inbox.filter((m) => !marked.includes(m.uid));
  },
  async markProcessed(uids) {
    marked.push(...uids);
  },
};

let uid = 0;
function mail(p: Partial<InboundEmail>): InboundEmail {
  uid++;
  return { uid: String(uid), messageId: `<in-${uid}@mail.example>`, inReplyTo: null, references: [], from: "", fromName: null, to: ["glowleaf@gmail.com"], subject: "", text: "", html: null, headers: {}, raw: "", date: null, ...p };
}

beforeEach(async () => {
  for (const k of ENV) saved[k] = process.env[k];
  for (const k of ENV) delete process.env[k];
  process.env.MAIL_PROVIDER = "gmail";
  process.env.MAIL_MODE = "live";
  process.env.GMAIL_USER = "glowleaf@gmail.com";
  process.env.GMAIL_APP_PASSWORD = "abcd efgh ijkl mnop";
  providerOverride.current = fake;
  mailRuntime.sleep = async () => {};
  sent = [];
  inbox = [];
  marked = [];
  failSend = { times: 0, retryable: true };
  failFetch = false;
  db = await useFreshTestDb();
});
afterEach(() => {
  providerOverride.current = null;
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function upload() {
  const bytes = makeWorkbook({
    Creators: [CREATOR_HEADER, ["C1", "Riya Kapoor", "riya@realmail.in", "Skincare", 10000, 14000], ["C2", "Aman Shah", "aman@realmail.in", "Skincare", 10000, 14000]],
    Invitations: [INVITE_HEADER, ["INV-001", "C1", "Glow Serum Launch", "1 Reel", "2026-12-15", "boss@realmail.in"], ["INV-002", "C2", "Glow Serum Launch", "1 Reel", "2026-12-15", "boss@realmail.in"]],
  });
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], "g.xlsx"));
  const res = await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }));
  expect(res.status).toBe(201);
  return (await res.json()).run_id as string;
}

const inviteTo = (addr: string) => sent.find((s) => s.to === addr && s.subject.includes("Collaboration invite"))!;
const outcome = async (runId: string, inv: string) =>
  (await db.query<{ outcome: string | null; agreed_fee: number | null; escalation_reason: string | null }>(`SELECT outcome, agreed_fee, escalation_reason FROM invitations WHERE run_id=$1 AND invite_id=$2`, [runId, inv])).rows[0];

describe("Gmail sending", () => {
  it("sends to the real roster addresses with the sender name, a plus-addressed Reply-To and our Message-ID", async () => {
    const runId = await upload();
    expect(sent.map((s) => s.to).sort()).toEqual(["aman@realmail.in", "riya@realmail.in"]);
    const riya = inviteTo("riya@realmail.in");
    expect(riya.from).toBe('"Team Glowleaf" <glowleaf@gmail.com>');
    expect(riya.replyTo).toBe(`glowleaf+INV-001.${runId.slice(0, 8)}@gmail.com`);
    expect(riya.messageId).toMatch(/^<invite\.INV-001\..+@outreach\.glowleaf>$/);
    expect(riya.subject.startsWith("[INV-001]")).toBe(true);
  });

  it("a test recipient redirect is never used with Gmail", async () => {
    process.env.MAIL_TEST_RECIPIENT = "someone@else.com";
    await upload();
    expect(sent.every((s) => s.to.endsWith("@realmail.in"))).toBe(true);
  });

  it("claims each send as PENDING first, so the same email is never sent twice", async () => {
    const runId = await upload();
    const before = sent.length;
    const args = { runId, inviteId: "INV-001", to: "riya@realmail.in", subject: "[INV-001] Collaboration invite: Glow Serum Launch", text: "Hi", kind: "INVITE" as const };
    const r = await db.tx((q) => deliver(q, args));
    expect(r.status).toBe("SENT");
    expect(sent.length).toBe(before);
    const rows = (await db.query(`SELECT 1 FROM messages WHERE run_id=$1 AND invite_id='INV-001' AND kind='INVITE'`, [runId])).rows;
    expect(rows).toHaveLength(1);
  });

  it("retries temporary SMTP failures, stops on permanent ones, and escalates the invitation", async () => {
    failSend = { times: 2, retryable: true };
    const runId = await upload();
    expect((await outcome(runId, "INV-001")).outcome).toBe(null);
    failSend = { times: 1, retryable: false };
    const second = await upload();
    const escalated = (await db.query<{ outcome: string }>(`SELECT outcome FROM invitations WHERE run_id=$1`, [second])).rows.filter((r) => r.outcome === "ESCALATED");
    expect(escalated).toHaveLength(1);
    expect(failSend.times).toBe(0); // one attempt only for a 550
  });
});

describe("Inbox polling", () => {
  it("matches a reply by its thread (In-Reply-To), confirms, and answers in the same thread", async () => {
    const runId = await upload();
    const invite = inviteTo("riya@realmail.in");
    inbox.push(mail({ from: "riya@realmail.in", subject: "Re: " + invite.subject, inReplyTo: invite.messageId, references: [invite.messageId], text: "Yes, happy to do it!\n\nOn Mon, Team Glowleaf wrote:\n> Fee: INR 10,000" }));
    const r = await pollInbox(db);
    expect(r).toMatchObject({ fetched: 1, handled: 1 });
    expect(await outcome(runId, "INV-001")).toMatchObject({ outcome: "CONFIRMED", agreed_fee: 10000 });
    const confirm = sent.find((s) => s.subject.startsWith("[INV-001] Confirmed"))!;
    expect(confirm.inReplyTo).toBe(inbox[0].messageId);
    expect(confirm.references).toEqual([invite.messageId, inbox[0].messageId]);
    expect(marked).toEqual([inbox[0].uid]);
  });

  it("matches by the plus-addressed Reply-To", async () => {
    const runId = await upload();
    inbox.push(mail({ from: "aman@realmail.in", to: [`glowleaf+INV-002.${runId.slice(0, 8)}@gmail.com`], subject: "about the collab", text: "Can you do 12k?" }));
    await pollInbox(db);
    expect(await outcome(runId, "INV-002")).toMatchObject({ outcome: "CONFIRMED", agreed_fee: 12000 });
  });

  it("matches by [INV-xxx] in the subject only when the sender is that creator", async () => {
    const runId = await upload();
    inbox.push(mail({ from: "stranger@else.com", subject: "Re: [INV-001] Collaboration invite", text: "Yes" }));
    inbox.push(mail({ from: "Riya@RealMail.in", subject: "Re: [INV-001] Collaboration invite", text: "Yes please" }));
    const r = await pollInbox(db);
    expect(r).toMatchObject({ handled: 1, unmatched: 1 });
    expect((await outcome(runId, "INV-001")).outcome).toBe("CONFIRMED");
    const log = (await db.query<{ type: string; run_id: string | null }>(`SELECT type, run_id FROM events WHERE type='INBOUND_UNMATCHED'`)).rows;
    expect(log).toEqual([{ type: "INBOUND_UNMATCHED", run_id: null }]);
  });

  it("drops a message it has already processed (same Message-ID seen twice)", async () => {
    const runId = await upload();
    const invite = inviteTo("riya@realmail.in");
    const m = mail({ from: "riya@realmail.in", subject: "Re: x", inReplyTo: invite.messageId, text: "Yes" });
    inbox.push(m);
    await pollInbox(db);
    marked = [];
    const sentBefore = sent.length;
    const r = await pollInbox(db);
    expect(r).toMatchObject({ duplicates: 1, handled: 0 });
    expect(sent.length).toBe(sentBefore);
    expect((await outcome(runId, "INV-001")).outcome).toBe("CONFIRMED");
  });

  it("ignores auto-replies and keeps waiting", async () => {
    const runId = await upload();
    const invite = inviteTo("riya@realmail.in");
    inbox.push(mail({ from: "riya@realmail.in", subject: "Automatic reply: " + invite.subject, inReplyTo: invite.messageId, headers: { "auto-submitted": "auto-replied" }, text: "I am out of office until Monday." }));
    await pollInbox(db);
    expect((await outcome(runId, "INV-001")).outcome).toBe(null);
  });

  it("a bounce escalates the invitation it belongs to, with the reason", async () => {
    const runId = await upload();
    const invite = inviteTo("aman@realmail.in");
    inbox.push(
      mail({
        from: "mailer-daemon@googlemail.com",
        subject: "Delivery Status Notification (Failure)",
        text: "Address not found\nYour message wasn't delivered to aman@realmail.in because the address couldn't be found.\nDiagnostic-Code: smtp; 550 5.1.1 The email account that you tried to reach does not exist.",
        raw: `Message-ID: ${invite.messageId}\nSubject: ${invite.subject}`,
      }),
    );
    const r = await pollInbox(db);
    expect(r.bounces).toBe(1);
    const inv = await outcome(runId, "INV-002");
    expect(inv.outcome).toBe("ESCALATED");
    expect(inv.escalation_reason).toMatch(/bounced: 550 5\.1\.1/);
    expect(sent.some((s) => s.subject === "ESCALATION [INV-002]" && s.to === "boss@realmail.in")).toBe(true);
  });

  it("an inbox poll failure is logged and the tick carries on", async () => {
    failFetch = true;
    const r = await pollInbox(db);
    expect(r.errors).toBe(1);
    const ev = (await db.query<{ type: string }>(`SELECT type FROM events WHERE type='INBOX_POLL_FAILED'`)).rows;
    expect(ev).toHaveLength(1);
  });

  it("recognises bounces and pulls out the SMTP reason", () => {
    expect(isBounce({ from: "MAILER-DAEMON@x.com", subject: "x", headers: {} })).toBe(true);
    expect(isBounce({ from: "a@b.com", subject: "Undeliverable: [INV-001] Invite", headers: {} })).toBe(true);
    expect(isBounce({ from: "a@b.com", subject: "Re: [INV-001]", headers: {} })).toBe(false);
    expect(bounceReason("blah\nDiagnostic-Code: smtp; 550 No such user here")).toBe("550 No such user here");
  });
});

describe("Production guard and conversation log", () => {
  it("refuses log-only mail in production unless explicitly allowed", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.MAIL_MODE = "log_only";
    expect(config.mailConfigError).toMatch(/log_only/);
    const fd = new FormData();
    fd.append("file", new File([new Uint8Array([1, 2, 3])], "x.xlsx"));
    const res = await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }));
    expect(res.status).toBe(503);
    process.env.ALLOW_LOG_ONLY = "true";
    expect(config.mailConfigError).toBeNull();
  });

  it("numbers every event 1, 2, 3... per run and rejects UPDATE and DELETE", async () => {
    const runId = await upload();
    const seqs = (await db.query<{ seq: number }>(`SELECT seq FROM events WHERE run_id=$1 ORDER BY seq`, [runId])).rows.map((r) => Number(r.seq));
    expect(seqs.length).toBeGreaterThan(2);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    await expect(db.tx((q) => q.query(`UPDATE events SET type='X' WHERE run_id=$1`, [runId]))).rejects.toThrow(/append-only/);
    await expect(db.tx((q) => q.query(`DELETE FROM events WHERE run_id=$1`, [runId]))).rejects.toThrow(/append-only/);
  });

  it("never writes secrets into the log", async () => {
    const { logEvent } = await import("@/lib/audit");
    const runId = await upload();
    await db.tx((q) => logEvent(q, runId, null, "TEST", { gmail_app_password: "secret!", nested: { apiKey: "k" }, ok: 1 }));
    const p = (await db.query<{ payload: Record<string, unknown> }>(`SELECT payload FROM events WHERE type='TEST'`)).rows[0].payload;
    expect(p).toEqual({ gmail_app_password: "[redacted]", nested: { apiKey: "[redacted]" }, ok: 1 });
  });
});

describe("only campaign mail is read from the connected inbox", () => {
  const h = (p: Partial<Parameters<typeof isCampaignMail>[0]>) => isCampaignMail({ subject: "", from: ["someone@gmail.com"], to: ["me@gmail.com"], inReplyTo: "", references: "", ...p });
  it("picks replies, plus-addressed mail and bounces", () => {
    expect(h({ subject: "Re: [INV-001] Collaboration invite: Glow Serum" })).toBe(true);
    expect(h({ subject: "Re: hello", inReplyTo: "<invite.inv-001.ab12cd34.riya@outreach.glowleaf>" })).toBe(true);
    expect(h({ subject: "ok", references: "<a@x> <counter.inv-002.ab12cd34.aman@outreach.glowleaf>" })).toBe(true);
    expect(h({ to: ["me+INV-003.ab12cd34@gmail.com"] })).toBe(true);
    expect(h({ from: ["mailer-daemon@googlemail.com"], subject: "Delivery Status Notification (Failure)" })).toBe(true);
  });
  it("leaves the owner's other mail alone", () => {
    expect(h({ subject: "Your order has shipped" })).toBe(false);
    expect(h({ subject: "Invoice INV2024 attached" })).toBe(false);
    expect(h({ subject: "Re: lunch?", inReplyTo: "<abc@mail.gmail.com>" })).toBe(false);
  });
});
