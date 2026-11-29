/**
 * Step 6: the golden run with real timers on a fake clock, the hard stop, the summary, the tick route,
 * the invariant checker after every run, and chaos checks (cron never firing, double ticks, replayed webhooks).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { POST as UPLOAD } from "@/app/api/runs/route";
import { POST as REPLY } from "@/app/api/replies/route";
import { GET as GET_RUN } from "@/app/api/runs/[id]/route";
import { GET as GET_OUTBOX } from "@/app/api/runs/[id]/outbox/route";
import { POST as TICK } from "@/app/api/tick/route";
import { useFreshTestDb, type Db } from "@/lib/db/client";
import { advanceRun } from "@/lib/runs/advance";
import { tickDue } from "@/lib/runs/tick";
import { checkInvariants } from "@/lib/testing/invariants";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "./helpers/workbook";

let db: Db;
const ids = Array.from({ length: 12 }, (_, i) => `INV-${String(i + 1).padStart(3, "0")}`);
const email = (i: number) => `creator${i + 1}@example.com`;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const later = (t0: number, s: number) => new Date(t0 + s * 1000);

async function upload(opts: { timing?: object; managers?: string[]; count?: number } = {}) {
  const n = opts.count ?? 12;
  const bytes = makeWorkbook({
    Creators: [CREATOR_HEADER, ...ids.slice(0, n).map((_, i) => [`C${i + 1}`, `Creator ${i + 1}`, email(i), "Skincare", 10000, 14000])],
    Invitations: [
      INVITE_HEADER,
      ...ids.slice(0, n).map((id, i) => [id, `C${i + 1}`, "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", opts.managers?.[i % opts.managers.length] ?? "manager@example.com"]),
    ],
  });
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], "golden.xlsx"));
  if (opts.timing) fd.append("timing", JSON.stringify(opts.timing));
  const res = await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }));
  expect(res.status).toBe(201);
  return (await res.json()).run_id as string;
}

async function reply(runId: string, inviteId: string, body: string) {
  const i = ids.indexOf(inviteId);
  const res = await REPLY(new Request("http://localhost/api/replies", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ run_id: runId, invite_id: inviteId, from: email(i), body }),
  }));
  return res.json();
}

async function snapshot(runId: string) {
  const run = await (await GET_RUN(new Request("http://localhost/x"), params(runId))).json();
  const outbox = (await (await GET_OUTBOX(new Request("http://localhost/x"), params(runId))).json()).messages;
  return { run, outbox };
}

async function expectInvariants(runId: string) {
  const { run, outbox } = await snapshot(runId);
  expect(checkInvariants(run, outbox)).toEqual([]);
  return { run, outbox };
}

beforeEach(async () => {
  process.env.DRY_RUN = "true";
  process.env.HOLD_NOTE_ENABLED = "true";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.TICK_SECRET;
  db = await useFreshTestDb();
});

describe("golden run with timers (20-second waits on a fake clock)", () => {
  it("closes all twelve and sends exactly one summary with the exact lines", async () => {
    const t0 = Date.now();
    const runId = await upload({ timing: { reminder_after_s: 20, final_after_s: 20, hard_stop_s: 300 } });

    for (const [id, text] of [
      ["INV-001", "Yes, happy to do it"],
      ["INV-002", "Can you do 12k?"],
      ["INV-003", "I charge 18,000"],
      ["INV-003", "Still need 16,000"],
      ["INV-004", "18,000 please"],
      ["INV-004", "ok 14,000"],
      ["INV-005", "Can I keep exclusivity for 3 months?"],
      ["INV-006", "Can you reuse my content in paid ads?"],
      ["INV-007", "Not interested, thanks"],
      ["INV-008", "hmm, maybe"],
      ["INV-008", "let me see"],
      ["INV-009", "hmm, maybe"],
      ["INV-009", "Yes, 10,000 is fine"],
      ["INV-012", "Please stop emailing me"],
    ]) {
      await reply(runId, id, text);
    }

    // T+10s: nothing is due yet.
    expect(await advanceRun(db, runId, later(t0, 10))).toMatchObject({ timers_fired: 0, completed: false });
    // T+25s: the one reminder goes to the two silent creators.
    expect(await advanceRun(db, runId, later(t0, 25))).toMatchObject({ timers_fired: 2, completed: false });
    await reply(runId, "INV-011", "Yes");
    // Re-running the same moment fires nothing twice.
    expect(await advanceRun(db, runId, later(t0, 25))).toMatchObject({ timers_fired: 0 });
    // T+50s: INV-010 is still silent after the reminder -> NO_RESPONSE -> everything closed -> summary.
    expect(await advanceRun(db, runId, later(t0, 50))).toMatchObject({ timers_fired: 1, completed: true });

    const { run, outbox } = await expectInvariants(runId);
    expect(run.status).toBe("COMPLETE");
    const summary = outbox.filter((m: { kind: string }) => m.kind === "SUMMARY");
    expect(summary).toHaveLength(1);
    expect(summary[0]).toMatchObject({ to: "manager@example.com", subject: "Creator outreach summary" });
    expect(summary[0].body).toBe(
      [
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
      ].join("\n"),
    );

    // Later ticks and polls change nothing and never send a second summary.
    await advanceRun(db, runId, later(t0, 400));
    await tickDue(db, later(t0, 400));
    expect((await snapshot(runId)).outbox.filter((m: { kind: string }) => m.kind === "SUMMARY")).toHaveLength(1);
  });
});

describe("silence, hard stop and the 2-hour promise (default timings)", () => {
  it("reminder at 40 min, NO_RESPONSE at 80 min, summary as soon as the last one closes", async () => {
    const t0 = Date.now();
    const runId = await upload({ count: 2 });
    await reply(runId, "INV-001", "Yes");
    expect((await advanceRun(db, runId, later(t0, 39 * 60))).timers_fired).toBe(0);
    expect((await advanceRun(db, runId, later(t0, 41 * 60))).timers_fired).toBe(1);
    const r = await advanceRun(db, runId, later(t0, 82 * 60));
    expect(r).toMatchObject({ timers_fired: 1, completed: true });
    const { run } = await expectInvariants(runId);
    expect(run.invitations.map((i: { outcome: string }) => i.outcome)).toEqual(["CONFIRMED", "NO_RESPONSE"]);
  });

  it("the hard stop at 105 min closes stragglers (silent NO_RESPONSE, mid-negotiation DECLINED) and sends the summary", async () => {
    const t0 = Date.now();
    const runId = await upload({ count: 3, timing: { reminder_after_s: 3000, final_after_s: 3000 } });
    await reply(runId, "INV-001", "I charge 18,000"); // countered, never answers
    await reply(runId, "INV-002", "hmm"); // clarified, never answers
    expect((await advanceRun(db, runId, later(t0, 104 * 60))).completed).toBe(false);
    const r = await advanceRun(db, runId, later(t0, 105 * 60 + 1));
    expect(r).toMatchObject({ completed: true });
    const { run, outbox } = await expectInvariants(runId);
    expect(run.invitations.map((i: { outcome: string }) => i.outcome)).toEqual(["DECLINED", "DECLINED", "NO_RESPONSE"]);
    expect(outbox.find((m: { kind: string }) => m.kind === "SUMMARY").body).toBe("INV-001 | DECLINED | -\nINV-002 | DECLINED | -\nINV-003 | NO_RESPONSE | -");
  });

  it("sends one summary per manager, each with only their invitations", async () => {
    const t0 = Date.now();
    const runId = await upload({ count: 4, managers: ["a@glowleaf.test", "b@glowleaf.test"] });
    await advanceRun(db, runId, later(t0, 106 * 60));
    const { outbox } = await expectInvariants(runId);
    const s = outbox.filter((m: { kind: string }) => m.kind === "SUMMARY");
    expect(s.map((m: { to: string; body: string }) => [m.to, m.body])).toEqual([
      ["a@glowleaf.test", "INV-001 | NO_RESPONSE | -\nINV-003 | NO_RESPONSE | -"],
      ["b@glowleaf.test", "INV-002 | NO_RESPONSE | -\nINV-004 | NO_RESPONSE | -"],
    ]);
  });
});

describe("chaos checks", () => {
  it("cron never fires: status polls alone advance the run", async () => {
    const runId = await upload({ count: 1, timing: { reminder_after_s: 0.05, final_after_s: 0.05 } });
    await new Promise((r) => setTimeout(r, 120));
    await GET_RUN(new Request("http://localhost/x"), params(runId)); // reminder
    await new Promise((r) => setTimeout(r, 120));
    const view = await (await GET_RUN(new Request("http://localhost/x"), params(runId))).json(); // cut-off + summary
    expect(view.status).toBe("COMPLETE");
    expect(view.invitations[0]).toMatchObject({ outcome: "NO_RESPONSE", reminder_count: 1 });
    await expectInvariants(runId);
  });

  it("two ticks at once never double-send a reminder or the summary", async () => {
    const t0 = Date.now();
    const runId = await upload({ count: 3 });
    await Promise.all([advanceRun(db, runId, later(t0, 41 * 60)), advanceRun(db, runId, later(t0, 41 * 60)), tickDue(db, later(t0, 41 * 60))]);
    await Promise.all([advanceRun(db, runId, later(t0, 90 * 60)), tickDue(db, later(t0, 90 * 60)), advanceRun(db, runId, later(t0, 90 * 60))]);
    const { outbox } = await expectInvariants(runId);
    expect(outbox.filter((m: { kind: string }) => m.kind === "REMINDER")).toHaveLength(3);
    expect(outbox.filter((m: { kind: string }) => m.kind === "SUMMARY")).toHaveLength(1);
  });

  it("a reply that arrives as the reminder fires is handled once, in one order", async () => {
    const t0 = Date.now();
    const runId = await upload({ count: 1 });
    await Promise.all([reply(runId, "INV-001", "Yes"), advanceRun(db, runId, later(t0, 41 * 60))]);
    const { run } = await expectInvariants(runId);
    expect(run.invitations[0].outcome).toBe("CONFIRMED");
  });
});

describe("POST /api/tick", () => {
  it("advances due runs, and enforces TICK_SECRET when set", async () => {
    await upload({ count: 1, timing: { reminder_after_s: 0.01 } });
    await new Promise((r) => setTimeout(r, 30));
    process.env.TICK_SECRET = "s3cret";
    expect((await TICK(new Request("http://localhost/api/tick", { method: "POST" }))).status).toBe(401);
    expect((await TICK(new Request("http://localhost/api/tick", { method: "POST", headers: { "x-tick-secret": "wrong!" } }))).status).toBe(401);
    const ok = await TICK(new Request("http://localhost/api/tick", { method: "POST", headers: { authorization: "Bearer s3cret" } }));
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.processed).toBe(1);
    expect(body.results[0].timers_fired).toBe(1);
  });
});

describe("invariant checker catches broken promises", () => {
  it("flags a second reminder, a fee above max, a wrong summary and mail after an opt-out", () => {
    const run = {
      run_id: "r",
      status: "COMPLETE",
      created_at: "2026-11-29T00:00:00Z",
      summary_sent_at: "2026-11-29T01:00:00Z",
      invitations: [
        { invite_id: "INV-001", manager_email: "m@x", creator_email: "c@x", outcome: "DECLINED", agreed_fee: null, standard_fee: 10000, max_fee: 14000, do_not_contact: true },
      ],
      events: [{ invite_id: "INV-001", at: "2026-11-29T00:10:00Z", type: "CLOSED_DECLINED", rule: "D1" }],
    };
    const msg = (kind: string, time: string, body = "", subject = "[INV-001] x", to = "c@x") => ({ invite_id: "INV-001", direction: "OUT", kind, to, subject, body, time });
    const v = checkInvariants(run, [
      msg("INVITE", "2026-11-29T00:00:01Z", "Fee: INR 10,000"),
      msg("REMINDER", "2026-11-29T00:05:00Z", "INR 18,000"),
      msg("REMINDER", "2026-11-29T00:06:00Z", "INR 10,000"),
      msg("DECLINE", "2026-11-29T00:20:00Z", "INR 14,000"),
      { ...msg("SUMMARY", "2026-11-29T03:00:00Z", "INV-001 | CONFIRMED | 12000", "Creator outreach summary", "m@x"), invite_id: null },
    ]);
    expect(v.join("\n")).toMatch(/INR 18000/);
    expect(v.join("\n")).toMatch(/2 REMINDER/);
    expect(v.join("\n")).toMatch(/after it closed/);
    expect(v.join("\n")).toMatch(/more than 2 hours/);
    expect(v.join("\n")).toMatch(/summary says INV-001 CONFIRMED/);
  });
});
