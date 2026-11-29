/**
 * The golden run from the design, driven by structured replies (step 5 adds reading raw email text,
 * step 6 adds real timers). Twelve invitations, every creator S = 10,000 and M = 14,000.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { useFreshTestDb, type Db } from "@/lib/db/client";
import { createRun } from "@/lib/runs/factory";
import { sendQueuedInvites } from "@/lib/runs/outreach";
import { processEvent } from "@/lib/core/executor";
import type { Classification, Intent } from "@/lib/core/types";
import { DEFAULT_TIMING } from "@/lib/runs/timing";

const cls = (intent: Intent, fee: number | null = null, terms: string[] = []): Classification => ({
  intent,
  fee,
  off_brief_terms: terms,
  confidence: 0.95,
  evidence: "",
});

let db: Db;
let runId: string;
const ids = Array.from({ length: 12 }, (_, i) => `INV-${String(i + 1).padStart(3, "0")}`);

async function reply(inviteId: string, c: Classification, text = "reply", messageId?: string) {
  return processEvent(db, runId, inviteId, { type: "REPLY", classification: c, text }, { from: `${inviteId}@creator.test`, subject: `Re: [${inviteId}]`, body: text, message_id: messageId });
}
const timer = (inviteId: string, type: "REMINDER_DUE" | "CUTOFF_DUE" | "HARD_STOP") => processEvent(db, runId, inviteId, { type });

async function outbox(inviteId?: string) {
  return (
    await db.query<{ invite_id: string; kind: string; to_addr: string; subject: string; body_text: string }>(
      `SELECT invite_id, kind, to_addr, subject, body_text FROM messages WHERE direction = 'OUT' ${inviteId ? "AND invite_id = $1" : ""} ORDER BY id`,
      inviteId ? [inviteId] : [],
    )
  ).rows;
}
async function row(inviteId: string) {
  return (
    await db.query<Record<string, unknown>>(`SELECT * FROM invitations WHERE run_id = $1 AND invite_id = $2`, [runId, inviteId])
  ).rows[0];
}

beforeEach(async () => {
  process.env.DRY_RUN = "true";
  process.env.HOLD_NOTE_ENABLED = "true";
  process.env.CONFIRM_BELOW_STANDARD_AT_ASK = "true";
  db = await useFreshTestDb();
  runId = await createRun(
    db,
    ids.map((_, i) => ({ creator_id: `C${i + 1}`, name: `Creator ${i + 1}`, email: `c${i + 1}@creator.test`, niche: "", standard_fee: 10000, max_fee: 14000 })),
    ids.map((id, i) => ({ invite_id: id, creator_id: `C${i + 1}`, campaign: "Glow Serum Launch", product: "Glow Serum Launch", deliverables: "1 Reel and 2 Stories", post_deadline: "2026-12-15", manager_email: "manager@glowleaf.test" })),
    DEFAULT_TIMING,
    "golden.xlsx",
  );
  expect(await sendQueuedInvites(db, runId)).toBe(12);
});

describe("golden run with structured replies", () => {
  it("closes every invitation with the expected outcome, fee and emails", async () => {
    await reply("INV-001", cls("ACCEPT"), "Yes, happy to do it");
    await reply("INV-002", cls("COUNTER_FEE", 12000), "Can you do 12k?");
    await reply("INV-003", cls("COUNTER_FEE", 18000), "I charge 18,000");
    await reply("INV-003", cls("COUNTER_FEE", 16000), "Still need 16,000");
    await reply("INV-004", cls("COUNTER_FEE", 18000), "I charge 18,000, 200k followers");
    await reply("INV-004", cls("ACCEPT", 14000), "ok 14,000");
    await reply("INV-005", cls("OFF_BRIEF_TERMS", null, ["exclusivity"]), "Can I keep exclusivity for 3 months?");
    await reply("INV-006", cls("OFF_BRIEF_TERMS", null, ["reuse content in paid ads"]), "Can you run my content in paid ads?");
    await reply("INV-007", cls("DECLINE"), "Not interested, thanks");
    await reply("INV-008", cls("UNCLEAR"), "hmm, maybe");
    await reply("INV-008", cls("UNCLEAR"), "let me see");
    await reply("INV-009", cls("UNCLEAR"), "hmm, maybe");
    await reply("INV-009", cls("ACCEPT", 10000), "Yes, 10,000 is fine");
    await reply("INV-012", cls("OPT_OUT"), "Please stop emailing me");

    // Silence: INV-010 never replies; INV-011 replies yes after the reminder.
    await timer("INV-010", "REMINDER_DUE");
    await timer("INV-011", "REMINDER_DUE");
    await reply("INV-011", cls("ACCEPT"), "Yes");
    await timer("INV-010", "CUTOFF_DUE");

    // Late events on closed invitations change nothing.
    await timer("INV-012", "REMINDER_DUE");
    await reply("INV-012", cls("ACCEPT"), "actually yes");
    await timer("INV-001", "HARD_STOP");

    const summary = (
      await db.query<{ invite_id: string; outcome: string; agreed_fee: number | null }>(
        `SELECT invite_id, outcome, agreed_fee FROM invitations WHERE run_id = $1 ORDER BY invite_id`,
        [runId],
      )
    ).rows.map((r) => `${r.invite_id} | ${r.outcome} | ${r.outcome === "CONFIRMED" ? r.agreed_fee : "-"}`);

    expect(summary).toEqual([
      "INV-001 | CONFIRMED | 10000",
      "INV-002 | CONFIRMED | 12000",
      "INV-003 | DECLINED | -",
      "INV-004 | CONFIRMED | 14000",
      "INV-005 | ESCALATED | -",
      "INV-006 | ESCALATED | -",
      "INV-007 | DECLINED | -",
      "INV-008 | DECLINED | -",
      "INV-009 | CONFIRMED | 10000",
      "INV-010 | NO_RESPONSE | -",
      "INV-011 | CONFIRMED | 10000",
      "INV-012 | DECLINED | -",
    ]);

    const kinds = async (id: string) => (await outbox(id)).map((m) => m.kind);
    expect(await kinds("INV-001")).toEqual(["INVITE", "CONFIRM"]);
    expect(await kinds("INV-002")).toEqual(["INVITE", "CONFIRM"]);
    expect(await kinds("INV-003")).toEqual(["INVITE", "COUNTER", "DECLINE"]);
    expect(await kinds("INV-004")).toEqual(["INVITE", "COUNTER", "CONFIRM"]);
    expect(await kinds("INV-005")).toEqual(["INVITE", "HOLD", "ESCALATION"]);
    expect(await kinds("INV-006")).toEqual(["INVITE", "HOLD", "ESCALATION"]);
    expect(await kinds("INV-007")).toEqual(["INVITE"]);
    expect(await kinds("INV-008")).toEqual(["INVITE", "CLARIFY"]);
    expect(await kinds("INV-009")).toEqual(["INVITE", "CLARIFY", "CONFIRM"]);
    expect(await kinds("INV-010")).toEqual(["INVITE", "REMINDER"]);
    expect(await kinds("INV-011")).toEqual(["INVITE", "REMINDER", "CONFIRM"]);
    expect(await kinds("INV-012")).toEqual(["INVITE"]); // zero emails after the opt-out

    // Exact manager subjects and content.
    const esc = (await outbox()).filter((m) => m.kind === "ESCALATION");
    expect(esc.map((m) => [m.subject, m.to_addr])).toEqual([
      ["ESCALATION [INV-005]", "manager@glowleaf.test"],
      ["ESCALATION [INV-006]", "manager@glowleaf.test"],
    ]);
    expect(esc[0].body_text).toContain('Their words: "Can I keep exclusivity for 3 months?"');
    expect(esc[0].body_text).toContain("neither agreed nor refused");

    // Fees quoted to creators.
    expect((await outbox("INV-003")).find((m) => m.kind === "COUNTER")!.body_text).toContain("INR 14,000");
    expect((await outbox("INV-002")).find((m) => m.kind === "CONFIRM")!.body_text).toContain("Agreed at INR 12,000");
    expect((await outbox("INV-004")).find((m) => m.kind === "CONFIRM")!.body_text).toContain("Agreed at INR 14,000");

    // Every creator subject is tagged; no creator email carries a fee outside {S, M, agreed F}.
    for (const m of (await outbox()).filter((m) => m.kind !== "ESCALATION")) {
      expect(m.subject.startsWith(`[${m.invite_id}]`)).toBe(true);
      for (const f of [...m.body_text.matchAll(/INR\s?([\d,]+)/g)].map((x) => Number(x[1].replace(/,/g, "")))) {
        expect([10000, 12000, 14000]).toContain(f);
      }
    }

    expect(await row("INV-012")).toMatchObject({ do_not_contact: true });
    expect(await row("INV-008")).toMatchObject({ clarification_count: 1 });
    expect(await row("INV-010")).toMatchObject({ reminder_count: 1 });
    expect(await row("INV-003")).toMatchObject({ counter_count: 1 });

    const late = (await db.query(`SELECT 1 FROM events WHERE invite_id = 'INV-012' AND type = 'LATE_REPLY'`)).rows;
    expect(late).toHaveLength(1);
  });
});

describe("executor behaviour", () => {
  it("drops a replayed reply with the same message id", async () => {
    const a = await reply("INV-003", cls("COUNTER_FEE", 18000), "18k", "msg-1");
    const b = await reply("INV-003", cls("COUNTER_FEE", 18000), "18k", "msg-1");
    expect(a.duplicate).toBe(false);
    expect(b.duplicate).toBe(true);
    expect((await row("INV-003")).counter_count).toBe(1);
    expect((await outbox("INV-003")).map((m) => m.kind)).toEqual(["INVITE", "COUNTER"]);
  });

  it("serialises two replies arriving at once on the same invitation", async () => {
    await Promise.all([reply("INV-003", cls("COUNTER_FEE", 18000), "18k"), reply("INV-003", cls("COUNTER_FEE", 19000), "19k")]);
    // One counter, then the second reply (still above max after the counter) is a polite no.
    expect((await outbox("INV-003")).map((m) => m.kind)).toEqual(["INVITE", "COUNTER", "DECLINE"]);
    expect((await row("INV-003")).outcome).toBe("DECLINED");
  });

  it("auto-replies are ignored and keep the reminder timer alive", async () => {
    const r = await reply("INV-001", cls("AUTO_REPLY"), "I am out of office");
    expect(r).toMatchObject({ ignored: true, rule: "D11" });
    const t = (await db.query<{ cancelled: boolean }>(`SELECT cancelled FROM timers WHERE invite_id = 'INV-001' AND type = 'REMINDER'`)).rows[0];
    expect(t.cancelled).toBe(false);
  });

  it("a reply cancels the pending reminder; a counter schedules a fresh wait", async () => {
    await reply("INV-003", cls("COUNTER_FEE", 18000), "18k");
    const timers = (await db.query<{ type: string; cancelled: boolean; done_at: unknown }>(
      `SELECT type, cancelled, done_at FROM timers WHERE invite_id = 'INV-003' ORDER BY type`,
    )).rows;
    expect(timers).toEqual([{ type: "REMINDER", cancelled: false, done_at: null }]);
  });

  it("opt-out cancels every timer for that creator", async () => {
    await reply("INV-012", cls("OPT_OUT"), "UNSUBSCRIBE");
    const live = (await db.query(`SELECT 1 FROM timers WHERE invite_id = 'INV-012' AND NOT cancelled AND done_at IS NULL`)).rows;
    expect(live).toHaveLength(0);
  });

  it("with the hold note switched off, an escalation only emails the manager", async () => {
    process.env.HOLD_NOTE_ENABLED = "false";
    await reply("INV-005", cls("OFF_BRIEF_TERMS", null, ["exclusivity"]), "exclusive please");
    expect((await outbox("INV-005")).map((m) => m.kind)).toEqual(["INVITE", "ESCALATION"]);
  });

  it("hard stop closes open invitations without emailing anyone", async () => {
    await reply("INV-002", cls("COUNTER_FEE", 18000), "18k");
    await timer("INV-001", "HARD_STOP");
    await timer("INV-002", "HARD_STOP");
    expect((await row("INV-001")).outcome).toBe("NO_RESPONSE");
    expect((await row("INV-002")).outcome).toBe("DECLINED");
    expect((await outbox("INV-001")).map((m) => m.kind)).toEqual(["INVITE"]);
  });

  it("a failed counter email escalates the invitation to the manager", async () => {
    process.env.DRY_RUN = "false";
    process.env.RESEND_API_KEY = "test";
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      // The counter to the creator fails; the escalation to the manager goes through.
      return calls === 1
        ? new Response(JSON.stringify({ message: "mailbox full" }), { status: 422 })
        : new Response(JSON.stringify({ id: `ok-${calls}` }), { status: 200 });
    }) as typeof fetch;
    try {
      await reply("INV-003", cls("COUNTER_FEE", 18000), "18k");
      const r = await row("INV-003");
      expect(r.outcome).toBe("ESCALATED");
      expect(String(r.escalation_reason)).toContain("mailbox full");
      expect((await outbox("INV-003")).map((m) => m.kind)).toEqual(["INVITE", "COUNTER", "ESCALATION"]);
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.RESEND_API_KEY;
      process.env.DRY_RUN = "true";
    }
  });
});
