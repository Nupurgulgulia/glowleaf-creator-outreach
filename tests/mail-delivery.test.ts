/** Step 7: real sending (mocked Resend), test-delivery redirect, retries, idempotency, threading, inbound webhook. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { POST as UPLOAD } from "@/app/api/runs/route";
import { POST as INBOUND } from "@/app/api/inbound/email/route";
import { useFreshTestDb, type Db } from "@/lib/db/client";
import { deliveredCopy, mailRuntime, sendMail } from "@/lib/mail/sender";
import { signSvix, verifySvix } from "@/lib/inbound/svix";
import { replyAddressTag } from "@/lib/replies/handle";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "./helpers/workbook";

const SECRET = "whsec_" + Buffer.from("glowleaf-test-secret-0123456789").toString("base64");
const ENV = ["DRY_RUN", "RESEND_API_KEY", "MAIL_TEST_RECIPIENT", "REPLY_DOMAIN", "RESEND_WEBHOOK_SECRET", "ANTHROPIC_API_KEY"];
const saved: Record<string, string | undefined> = {};

interface Sent {
  to: string[];
  subject: string;
  text: string;
  reply_to?: string;
  headers?: Record<string, string>;
  key: string | null;
}
let sent: Sent[];
let received: Record<string, { from: string; to: string[]; subject: string; text: string }>;
let failNext: { status: number; times: number };
const realFetch = mailRuntime.fetch;
const realSleep = mailRuntime.sleep;

function installFakeResend() {
  sent = [];
  received = {};
  failNext = { status: 0, times: 0 };
  const seenKeys = new Map<string, string>();
  mailRuntime.sleep = async () => {};
  mailRuntime.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://api.resend.com/emails/receiving/")) {
      const id = decodeURIComponent(url.split("/").pop()!);
      const r = received[id];
      if (!r) return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
      return new Response(JSON.stringify({ id, ...r, html: null, headers: { from: r.from }, message_id: `<${id}@mail>` }), { status: 200 });
    }
    if (failNext.times > 0) {
      failNext.times--;
      return new Response(JSON.stringify({ name: "rate_limit_exceeded", message: "Too many requests" }), {
        status: failNext.status,
        headers: { "retry-after": "1" },
      });
    }
    const h = new Headers(init?.headers);
    const key = h.get("idempotency-key");
    if (key && seenKeys.has(key)) return new Response(JSON.stringify({ id: seenKeys.get(key) }), { status: 200 });
    const body = JSON.parse(String(init?.body)) as Sent;
    const id = `re_${sent.length + 1}`;
    sent.push({ ...body, key });
    if (key) seenKeys.set(key, id);
    return new Response(JSON.stringify({ id }), { status: 200 });
  };
}

const ids = ["INV-001", "INV-002"];
async function upload() {
  const bytes = makeWorkbook({
    Creators: [
      CREATOR_HEADER,
      ["C1", "Riya", "riya@example.com", "Skincare", 10000, 14000],
      ["C2", "Aman", "aman@example.com", "Skincare", 10000, 14000],
    ],
    Invitations: [INVITE_HEADER, ...ids.map((id, i) => [id, `C${i + 1}`, "Glow Serum Launch", "1 Reel", "2026-12-15", "manager@example.com"])],
  });
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], "t.xlsx"));
  const res = await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }));
  expect(res.status).toBe(201);
  return (await res.json()).run_id as string;
}

function webhook(emailId: string, sign = true, secret = SECRET) {
  const r = received[emailId];
  const body = JSON.stringify({
    type: "email.received",
    created_at: new Date().toISOString(),
    data: { email_id: emailId, from: r?.from, to: r?.to, subject: r?.subject },
  });
  const id = `msg_${emailId}`;
  const ts = String(Math.floor(Date.now() / 1000));
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (sign) Object.assign(headers, { "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,${signSvix(secret, id, ts, body)}` });
  return INBOUND(new Request("http://localhost/api/inbound/email", { method: "POST", headers, body }));
}

let db: Db;
beforeEach(async () => {
  for (const k of ENV) saved[k] = process.env[k];
  for (const k of ENV) delete process.env[k];
  process.env.DRY_RUN = "false";
  process.env.RESEND_API_KEY = "re_fake";
  installFakeResend();
  db = await useFreshTestDb();
});
afterEach(() => {
  mailRuntime.fetch = realFetch;
  mailRuntime.sleep = realSleep;
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("sending through Resend", () => {
  it("sends each invitation for real with a stable idempotency key and Message-ID", async () => {
    await upload();
    expect(sent.map((s) => s.to[0]).sort()).toEqual(["aman@example.com", "riya@example.com"]);
    for (const s of sent) {
      expect(s.key).toMatch(/^[0-9a-f]{64}$/);
      expect(s.headers?.["Message-ID"]).toMatch(/^<invite\.INV-00\d\..+@outreach\.glowleaf>$/);
      expect(s.headers?.["In-Reply-To"]).toBeUndefined();
    }
    const out = (await db.tx((q) => q.query<{ status: string }>(`SELECT status FROM messages WHERE kind='INVITE'`))).rows;
    expect(out.length).toBe(2);
    expect(out.every((m) => m.status === "SENT")).toBe(true);
  });

  it("test-delivery mode readdresses every email to one inbox but keeps the real recipient on record", async () => {
    process.env.MAIL_TEST_RECIPIENT = "tester@example.org";
    await upload();
    expect(sent.every((s) => s.to[0] === "tester@example.org")).toBe(true);
    const riya = sent.find((s) => s.subject.includes("(for riya@example.com)"))!;
    expect(riya.subject.startsWith("[INV-001]")).toBe(true);
    expect(riya.text).toMatch(/^\[Test delivery: this email was addressed to riya@example.com/);
    const rows = (
      await db.tx((q) =>
        q.query<{ to_addr: string; delivered_to: string; subject: string }>(
          `SELECT to_addr, delivered_to, subject FROM messages WHERE kind='INVITE' ORDER BY invite_id`,
        ),
      )
    ).rows;
    expect(rows.map((r) => r.to_addr)).toEqual(["riya@example.com", "aman@example.com"]);
    expect(rows.every((r) => r.delivered_to === "tester@example.org" && !r.subject.includes("(for"))).toBe(true);
  });

  it("deliveredCopy leaves mail alone when no test recipient is set", () => {
    const m = { to: "a@b.com", subject: "[INV-1] x", text: "hi", kind: "INVITE" as const };
    expect(deliveredCopy(m)).toEqual({ to: "a@b.com", subject: "[INV-1] x", text: "hi" });
  });

  it("retries 429s with backoff, then succeeds", async () => {
    failNext = { status: 429, times: 2 };
    const r = await sendMail({ to: "a@b.com", subject: "s", text: "t", kind: "INVITE", idempotencyKey: "k1" });
    expect(r).toMatchObject({ status: "SENT", attempts: 3 });
    expect(sent).toHaveLength(1);
  });

  it("gives up after 3 attempts and reports FAILED", async () => {
    failNext = { status: 503, times: 5 };
    const r = await sendMail({ to: "a@b.com", subject: "s", text: "t", kind: "INVITE" });
    expect(r.status).toBe("FAILED");
    expect(failNext.times).toBe(2);
  });

  it("does not retry a permanent 4xx", async () => {
    failNext = { status: 422, times: 5 };
    const r = await sendMail({ to: "a@b.com", subject: "s", text: "t", kind: "INVITE" });
    expect(r.status).toBe("FAILED");
    expect(failNext.times).toBe(4);
  });

  it("a failed invitation send escalates instead of leaving the creator waiting", async () => {
    failNext = { status: 500, times: 3 };
    const runId = await upload();
    const inv = (
      await db.tx((q) => q.query<{ outcome: string | null }>(`SELECT outcome FROM invitations WHERE run_id=$1`, [runId]))
    ).rows;
    expect(inv.filter((i) => i.outcome === "ESCALATED")).toHaveLength(1);
  });
});

describe("inbound email webhook", () => {
  async function setup() {
    process.env.REPLY_DOMAIN = "abc123.resend.app";
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    const runId = await upload();
    return { runId };
  }

  it("parses reply+ addresses", () => {
    expect(replyAddressTag(["x@y.com", "reply+INV-007.ab12cd34@abc.resend.app"])).toEqual({ inviteId: "INV-007", runPrefix: "ab12cd34" });
    expect(replyAddressTag("reply+INV-7@d.com")).toEqual({ inviteId: "INV-7", runPrefix: null });
    expect(replyAddressTag("someone@d.com")).toBeNull();
  });

  it("invitations carry a reply+ address on the receiving domain", async () => {
    const { runId } = await setup();
    const invite = sent.find((s) => s.to[0] === "riya@example.com")!;
    expect(invite.reply_to).toBe(`reply+INV-001.${runId.slice(0, 8)}@abc123.resend.app`);
  });

  it("a signed reply is fetched, classified and answered in the same thread; a retried webhook is a no-op", async () => {
    const { runId } = await setup();
    const invite = sent.find((s) => s.to[0] === "riya@example.com")!;
    received["em_1"] = {
      from: "Riya <riya@example.com>",
      to: [invite.reply_to!],
      subject: "Re: " + invite.subject,
      text: "Yes, happy to do it!\n\nOn Sat, Glowleaf wrote:\n> Fee: INR 10,000",
    };
    const res = await webhook("em_1");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ accepted: true, run_id: runId, invite_id: "INV-001", outcome: "CONFIRMED" });
    const confirm = sent.find((s) => s.subject.startsWith("[INV-001]") && s !== invite)!;
    expect(confirm.headers?.["In-Reply-To"]).toBe(invite.headers?.["Message-ID"]);
    expect(confirm.headers?.["References"]).toContain(invite.headers!["Message-ID"]);

    const before = sent.length;
    const again = await webhook("em_1");
    expect(await again.json()).toMatchObject({ duplicate: true });
    expect(sent.length).toBe(before);
  });

  it("in test-delivery mode a reply from the tester's inbox counts as the creator's", async () => {
    process.env.MAIL_TEST_RECIPIENT = "tester@example.org";
    await setup();
    const copy = sent.find((s) => s.subject.includes("(for aman@example.com)"))!;
    received["em_2"] = { from: "Tester <tester@example.org>", to: [copy.reply_to!], subject: "Re: " + copy.subject, text: "Can you do 12000?" };
    const res = await webhook("em_2");
    expect(await res.json()).toMatchObject({ accepted: true, invite_id: "INV-002", outcome: "CONFIRMED" });
    const inbound = (await db.tx((q) => q.query<{ from_addr: string }>(`SELECT from_addr FROM messages WHERE direction='IN'`))).rows;
    expect(inbound[0].from_addr).toBe("aman@example.com");
  });

  it("rejects a bad or missing signature", async () => {
    await setup();
    received["em_3"] = { from: "riya@example.com", to: ["reply+INV-001@abc123.resend.app"], subject: "Re: x", text: "yes" };
    expect((await webhook("em_3", false)).status).toBe(401);
    expect((await webhook("em_3", true, "whsec_" + Buffer.from("wrong").toString("base64"))).status).toBe(401);
  });

  it("ignores other event types and unknown invitations without asking Resend to retry", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    const body = JSON.stringify({ type: "email.delivered", data: {} });
    const ts = String(Math.floor(Date.now() / 1000));
    const r = await INBOUND(
      new Request("http://localhost/api/inbound/email", {
        method: "POST",
        headers: { "svix-id": "m", "svix-timestamp": ts, "svix-signature": `v1,${signSvix(SECRET, "m", ts, body)}` },
        body,
      }),
    );
    expect(await r.json()).toMatchObject({ ignored: true });
    received["em_4"] = { from: "stranger@x.com", to: ["hello@abc123.resend.app"], subject: "Hi", text: "hello" };
    const res = await webhook("em_4");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ accepted: false, code: "INVITATION_NOT_FOUND" });
  });

  it("verifySvix enforces the 5-minute timestamp window", () => {
    const ts = String(Math.floor(Date.now() / 1000) - 3600);
    const sig = signSvix(SECRET, "id", ts, "{}");
    expect(verifySvix(SECRET, { id: "id", timestamp: ts, signature: `v1,${sig}` }, "{}")).toMatchObject({ ok: false });
  });
});
