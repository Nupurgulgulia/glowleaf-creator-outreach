/** Manager decisions on escalations: POST /api/runs/{id}/invitations/{inviteId}/resolve. */
import { describe, it, expect, beforeEach } from "vitest";
import { POST as UPLOAD } from "@/app/api/runs/route";
import { POST as REPLY } from "@/app/api/replies/route";
import { POST as RESOLVE } from "@/app/api/runs/[id]/invitations/[inviteId]/resolve/route";
import { GET as CHECK } from "@/app/api/runs/[id]/check/route";
import { useFreshTestDb, type Db } from "@/lib/db/client";
import { getOutbox, getRunView } from "@/lib/runs/queries";
import { checkGuard } from "./helpers/guard";
import { checkInvariants, type MessageJson, type RunJson } from "@/lib/testing/invariants";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "./helpers/workbook";

let db: Db;
let runId: string;

beforeEach(async () => {
  delete process.env.RESEND_API_KEY;
  process.env.APP_URL = "https://app.example";
  db = await useFreshTestDb();
  const bytes = makeWorkbook({
    Creators: [
      CREATOR_HEADER,
      ["C1", "Ira Das", "ira@example.com", "Skincare", 10000, 14000],
      ["C2", "Dev Rao", "dev@example.com", "Skincare", 10000, 14000],
      ["C3", "Riya", "riya@example.com", "Skincare", 10000, 14000],
    ],
    Invitations: [
      INVITE_HEADER,
      ["INV-001", "C1", "Glow", "1 Reel", "2026-12-15", "m@example.com"],
      ["INV-002", "C2", "Glow", "1 Reel", "2026-12-15", "m@example.com"],
      ["INV-003", "C3", "Glow", "1 Reel", "2026-12-15", "m@example.com"],
    ],
  });
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], "r.xlsx"));
  runId = (await (await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }))).json()).run_id;
  const reply = (invite_id: string, from: string, body: string) =>
    REPLY(new Request("http://localhost/api/replies", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run_id: runId, invite_id, from, body }) }));
  await reply("INV-001", "ira@example.com", "Can I keep exclusivity for 3 months?");
  await reply("INV-002", "dev@example.com", "Can you reuse my content in paid ads?");
  await reply("INV-003", "riya@example.com", "Yes, happy to do it");
});

const resolve = async (inviteId: string, body: unknown) => {
  const res = await RESOLVE(
    new Request(`http://localhost/api/runs/${runId}/invitations/${inviteId}/resolve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: runId, inviteId }) },
  );
  return { status: res.status, body: await res.json() };
};

describe("manager decisions on escalations", () => {
  it("the escalation email links to the decision in the app", async () => {
    const esc = (await getOutbox(db, runId))!.find((m) => m.kind === "ESCALATION" && m.invite_id === "INV-001")!;
    expect(esc.body).toContain(`https://app.example/runs/${runId}?invite=INV-001`);
  });

  it("approve at a fee up to max: one confirmation at exactly that fee, outcome stays ESCALATED, summary untouched", async () => {
    const summaryBefore = (await getOutbox(db, runId))!.filter((m) => m.kind === "SUMMARY");
    const r = await resolve("INV-001", { decision: "APPROVE", fee: 13000, note: "ok for 3 months" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ outcome: "ESCALATED", resolution: "APPROVED", resolved_fee: 13000, email: { kind: "RESOLVE_CONFIRM", to: "ira@example.com" } });

    const out = (await getOutbox(db, runId))!;
    const mail = out.filter((m) => m.invite_id === "INV-001" && m.kind === "RESOLVE_CONFIRM");
    expect(mail).toHaveLength(1);
    expect(mail[0].subject).toBe("[INV-001] Confirmed: Glow");
    expect(mail[0].body).toContain("INR 13,000");
    expect(out.filter((m) => m.kind === "SUMMARY")).toEqual(summaryBefore);

    const view = (await getRunView(db, runId))!;
    expect(view.invitations.find((i) => i.invite_id === "INV-001")).toMatchObject({ outcome: "ESCALATED", resolution: "APPROVED", resolved_fee: 13000, resolution_note: "ok for 3 months" });
    expect((view.events as unknown as { type: string; invite_id: string }[]).some((e) => e.type === "MANAGER_APPROVED" && e.invite_id === "INV-001")).toBe(true);
  });

  it("decline: one polite close with no fee in it", async () => {
    const r = await resolve("INV-002", { decision: "DECLINE" });
    expect(r.status).toBe(200);
    const mail = (await getOutbox(db, runId))!.filter((m) => m.invite_id === "INV-002" && m.kind === "RESOLVE_DECLINE");
    expect(mail).toHaveLength(1);
    expect(mail[0].body).not.toMatch(/INR/);
  });

  it("refuses a fee above max, a second decision, and non-escalated invitations", async () => {
    expect(await resolve("INV-001", { decision: "APPROVE", fee: 14001 })).toMatchObject({ status: 422, body: { code: "FEE_ABOVE_MAX" } });
    expect(await resolve("INV-001", { decision: "APPROVE", fee: "abc" })).toMatchObject({ status: 400, body: { code: "BAD_FEE" } });
    expect(await resolve("INV-001", { decision: "MAYBE" })).toMatchObject({ status: 400, body: { code: "BAD_DECISION" } });
    expect(await resolve("INV-003", { decision: "DECLINE" })).toMatchObject({ status: 409, body: { code: "NOT_ESCALATED" } });
    expect(await resolve("INV-009", { decision: "DECLINE" })).toMatchObject({ status: 404 });
    expect((await resolve("INV-001", { decision: "APPROVE", fee: 14000 })).status).toBe(200);
    expect(await resolve("INV-001", { decision: "DECLINE" })).toMatchObject({ status: 409, body: { code: "ALREADY_RESOLVED" } });
    // Nothing extra was sent by the refused attempts.
    expect((await getOutbox(db, runId))!.filter((m) => String(m.kind).startsWith("RESOLVE_"))).toHaveLength(1);
  });

  it("two managers clicking at once: exactly one decision and one email", async () => {
    const [a, b] = await Promise.all([resolve("INV-002", { decision: "APPROVE", fee: 12000 }), resolve("INV-002", { decision: "DECLINE" })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await getOutbox(db, runId))!.filter((m) => m.invite_id === "INV-002" && String(m.kind).startsWith("RESOLVE_"))).toHaveLength(1);
  });

  it("the database refuses an approved fee above max even if the code were bypassed", async () => {
    await expect(
      db.tx((q) => q.query(`UPDATE invitations SET resolution='APPROVED', resolved_fee=20000, resolved_at=now() WHERE run_id=$1 AND invite_id='INV-001'`, [runId])),
    ).rejects.toThrow(/resolution_valid/);
  });

  it("the safety checks still pass after decisions", async () => {
    await resolve("INV-001", { decision: "APPROVE", fee: 12000 });
    await resolve("INV-002", { decision: "DECLINE" });
    const res = await CHECK(new Request(`http://localhost/api/runs/${runId}/check`), { params: Promise.resolve({ id: runId }) });
    const body = await res.json();
    expect(body).toMatchObject({ status: "COMPLETE", ok: true, violations: [] });

    // The checker would catch a decision email with no recorded decision behind it.
    const view = (await getRunView(db, runId))! as unknown as RunJson;
    const tampered = { ...view, invitations: view.invitations.map((i) => ({ ...i, resolution: null, resolved_fee: null })) };
    const violations = checkInvariants(tampered, (await getOutbox(db, runId))! as unknown as MessageJson[]);
    expect(violations.some((v) => v.includes("RESOLVE_CONFIRM sent after it closed"))).toBe(true);
  });

  it("the guardrail allows a decision email only for an unresolved escalation", () => {
    expect(checkGuard({ outcome: "ESCALATED" }, "RESOLVE_CONFIRM").allow).toBe(true);
    expect(checkGuard({ outcome: "ESCALATED", resolution: "APPROVED" }, "RESOLVE_CONFIRM").allow).toBe(false);
    expect(checkGuard({ outcome: "CONFIRMED" }, "RESOLVE_DECLINE").allow).toBe(false);
    expect(checkGuard({ outcome: "ESCALATED", do_not_contact: true }, "RESOLVE_DECLINE").allow).toBe(false);
  });
});
