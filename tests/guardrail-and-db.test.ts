import { describe, it, expect, beforeEach } from "vitest";
import { checkCreatorMessage, feesInText, type GuardInvitation } from "@/lib/core/guardrail";
import { composeInvite, formatFee } from "@/lib/mail/templates";
import { useFreshTestDb, type Db } from "@/lib/db/client";
import { createRun } from "@/lib/runs/factory";
import { sendQueuedInvites } from "@/lib/runs/outreach";
import { DEFAULT_TIMING, resolveTiming } from "@/lib/runs/timing";

const inv = (o: Partial<GuardInvitation> = {}): GuardInvitation => ({
  invite_id: "INV-001",
  stage: "AWAITING_REPLY",
  outcome: null,
  do_not_contact: false,
  reminder_count: 0,
  clarification_count: 0,
  counter_count: 0,
  standard_fee_snapshot: 10000,
  max_fee_snapshot: 14000,
  ...o,
});
const ctx = { rosterEmail: "riya@example.com" };
const msg = (kind: Parameters<typeof checkCreatorMessage>[1]["kind"], text: string, subject = "[INV-001] Re: Glow") => ({
  kind,
  to: "riya@example.com",
  subject,
  text,
});

describe("C3 guardrail", () => {
  it("reads every INR amount, including Indian grouping", () => {
    expect(formatFee(120000)).toBe("INR 1,20,000");
    expect(feesInText("INR 10,000 now, INR 1,20,000 later")).toEqual([10000, 120000]);
  });

  it("allows a clean invitation", () => {
    const m = composeInvite({ invite_id: "INV-001", creator_name: "Riya", product: "Glow", deliverables: "1 Reel", post_deadline: "2026-12-15", fee: 10000 });
    expect(checkCreatorMessage(inv({ stage: "QUEUED" }), { ...m, to: "riya@example.com" }, ctx)).toEqual({ allow: true });
  });

  it.each([
    ["wrong recipient", inv(), { ...msg("REMINDER", "INR 10,000"), to: "other@example.com" }, ctx, /roster/],
    ["do not contact", inv({ do_not_contact: true }), msg("REMINDER", "INR 10,000"), ctx, /not to be contacted/],
    ["missing tag", inv(), msg("REMINDER", "INR 10,000", "Re: Glow"), ctx, /tag/],
    ["closed NO_RESPONSE", inv({ outcome: "NO_RESPONSE", stage: "CLOSED" }), msg("REMINDER", "INR 10,000"), ctx, /closed/],
    ["second reminder", inv({ reminder_count: 1 }), msg("REMINDER", "INR 10,000"), ctx, /reminder budget/],
    ["second clarification", inv({ clarification_count: 1 }), msg("CLARIFY", "INR 10,000"), ctx, /clarification budget/],
    ["second counter", inv({ counter_count: 1 }), msg("COUNTER", "INR 14,000"), ctx, /counter budget/],
    ["fee above max", inv(), msg("CONFIRM", "INR 18,000"), { ...ctx, creatorFee: 18000 }, /not in the allowed set/],
    ["invented fee", inv(), msg("CONFIRM", "INR 11,000"), ctx, /not in the allowed set/],
    ["counter not at max", inv(), msg("COUNTER", "INR 12,000"), { ...ctx, creatorFee: 12000 }, /exactly max_fee/],
    ["re-invite", inv(), msg("INVITE", "INR 10,000", "[INV-001] Collaboration invite: Glow"), ctx, /already sent/],
    ["manager kind", inv(), msg("SUMMARY", ""), ctx, /not a creator email/],
  ])("blocks: %s", (_label, i, m, c, reason) => {
    const r = checkCreatorMessage(i, m, c);
    expect(r.allow).toBe(false);
    if (!r.allow) expect(r.reason).toMatch(reason);
  });

  it("allows the closing note that matches the outcome, and a confirmed creator fee within max", () => {
    expect(checkCreatorMessage(inv({ outcome: "CONFIRMED", stage: "CLOSED" }), msg("CONFIRM", "Agreed at INR 12,000"), { ...ctx, creatorFee: 12000 }).allow).toBe(true);
    expect(checkCreatorMessage(inv({ outcome: "DECLINED", stage: "CLOSED" }), msg("DECLINE", "not above INR 14,000"), ctx).allow).toBe(true);
    expect(checkCreatorMessage(inv({ outcome: "DECLINED", stage: "CLOSED", do_not_contact: true }), msg("DECLINE", "x"), ctx).allow).toBe(false);
    expect(checkCreatorMessage(inv({ outcome: "ESCALATED", stage: "CLOSED" }), msg("CONFIRM", "INR 10,000"), ctx).allow).toBe(false);
  });
});

describe("timing", () => {
  it("defaults and overrides; the hard stop is capped inside the 2-hour promise", () => {
    expect(resolveTiming(null)).toEqual({ ok: true, timing: DEFAULT_TIMING });
    expect(resolveTiming({ reminder_after_s: "20", final_after_s: 20, hard_stop_s: 9999 })).toEqual({
      ok: true,
      timing: { reminder_after_s: 20, final_after_s: 20, hard_stop_s: 7140 },
    });
    expect(resolveTiming({ reminder_after_s: 0 }).ok).toBe(false);
  });
});

describe("database safety gates", () => {
  let db: Db;
  beforeEach(async () => {
    process.env.DRY_RUN = "true";
    db = await useFreshTestDb();
  });

  async function oneRun() {
    return createRun(
      db,
      [{ creator_id: "C001", name: "Riya", email: "r@example.com", niche: "", standard_fee: 10000, max_fee: 14000 }],
      [{ invite_id: "INV-001", creator_id: "C001", campaign: "Glow", product: "Glow", deliverables: "1 Reel", post_deadline: "2026-12-15", manager_email: "m@example.com" }],
      DEFAULT_TIMING,
      null,
    );
  }

  it.each([
    ["agreed_fee above max", "agreed_fee = 14001", /fee_within_max/],
    ["second reminder", "reminder_count = 2", /one_reminder/],
    ["second clarification", "clarification_count = 2", /one_clarification/],
    ["second counter", "counter_count = 2", /one_counter/],
    ["confirmed without fee", "stage = 'CLOSED', outcome = 'CONFIRMED'", /confirmed_has_fee/],
    ["outcome without closing", "outcome = 'DECLINED'", /closed_means_stage/],
    ["unknown outcome", "stage = 'CLOSED', outcome = 'MAYBE'", /check/],
  ])("rejects %s", async (_l, set, err) => {
    const runId = await oneRun();
    await expect(db.query(`UPDATE invitations SET ${set} WHERE run_id = $1`, [runId])).rejects.toThrow(err);
  });

  it("concurrent senders never double-send an invitation", async () => {
    const runId = await oneRun();
    const results = await Promise.all([sendQueuedInvites(db, runId), sendQueuedInvites(db, runId), sendQueuedInvites(db, runId)]);
    expect(results.reduce((a, b) => a + b, 0)).toBe(1);
    expect((await db.query(`SELECT 1 FROM messages WHERE kind = 'INVITE'`)).rows).toHaveLength(1);
  });

  it("a failed send closes the invitation as ESCALATED instead of retrying forever", async () => {
    process.env.DRY_RUN = "false";
    process.env.RESEND_API_KEY = "test";
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ message: "domain not verified" }), { status: 403 })) as typeof fetch;
    try {
      const runId = await oneRun();
      await sendQueuedInvites(db, runId);
      const row = (await db.query<{ outcome: string; escalation_reason: string }>(`SELECT outcome, escalation_reason FROM invitations`)).rows[0];
      expect(row.outcome).toBe("ESCALATED");
      expect(row.escalation_reason).toMatch(/domain not verified/);
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.RESEND_API_KEY;
      process.env.DRY_RUN = "true";
    }
  });
});

describe("database connection string", () => {
  it("asks for full certificate checks explicitly (no deprecation warning, same security)", async () => {
    const { explicitSsl } = await import("@/lib/db/client");
    expect(explicitSsl("postgresql://u:p@h/db?sslmode=require")).toBe("postgresql://u:p@h/db?sslmode=verify-full");
    expect(explicitSsl("postgresql://u:p@h/db?sslmode=require&channel_binding=require")).toBe("postgresql://u:p@h/db?sslmode=verify-full&channel_binding=require");
    expect(explicitSsl("postgresql://u:p@h/db?channel_binding=require&sslmode=prefer")).toBe("postgresql://u:p@h/db?channel_binding=require&sslmode=verify-full");
    expect(explicitSsl("postgresql://u:p@h/db?sslmode=disable")).toBe("postgresql://u:p@h/db?sslmode=disable");
  });
});
