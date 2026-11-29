/** The golden run through the real HTTP routes with raw reply text (rules classifier; timers driven directly until step 6). */
import { describe, it, expect, beforeEach } from "vitest";
import { POST as UPLOAD } from "@/app/api/runs/route";
import { POST as REPLY } from "@/app/api/replies/route";
import { useFreshTestDb, type Db } from "@/lib/db/client";
import { processEvent } from "@/lib/core/executor";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "./helpers/workbook";

let db: Db;
let runId: string;
const ids = Array.from({ length: 12 }, (_, i) => `INV-${String(i + 1).padStart(3, "0")}`);
const email = (i: number) => `creator${i + 1}@example.com`;

async function upload() {
  const bytes = makeWorkbook({
    Creators: [CREATOR_HEADER, ...ids.map((_, i) => [`C${i + 1}`, `Creator ${i + 1}`, email(i), "Skincare", 10000, 14000])],
    Invitations: [INVITE_HEADER, ...ids.map((id, i) => [id, `C${i + 1}`, "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", "manager@example.com"])],
  });
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], "golden.xlsx"));
  const res = await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }));
  expect(res.status).toBe(201);
  return (await res.json()).run_id as string;
}

async function reply(inviteId: string, body: string, extra: Record<string, unknown> = {}) {
  const i = ids.indexOf(inviteId);
  const res = await REPLY(
    new Request("http://localhost/api/replies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ invite_id: inviteId, from: email(i), subject: `Re: [${inviteId}] Collaboration invite: Glow Serum Launch`, body, ...extra }),
    }),
  );
  return { status: res.status, body: await res.json() };
}

const quoted = (text: string) => `${text}\n\nOn Sat, 28 Nov 2026, Glowleaf wrote:\n> Fee: INR 10,000\n> What we need: 1 Reel and 2 Stories`;

beforeEach(async () => {
  process.env.DRY_RUN = "true";
  process.env.HOLD_NOTE_ENABLED = "true";
  delete process.env.ANTHROPIC_API_KEY;
  db = await useFreshTestDb();
  runId = await upload();
});

describe("POST /api/replies: golden run from raw text", () => {
  it("reaches the exact expected summary", async () => {
    const steps: [string, string, string][] = [
      ["INV-001", "Yes, happy to do it", "D3"],
      ["INV-002", quoted("Can you do 12k?"), "D5"],
      ["INV-003", "I charge 18,000, I have 200k followers and another offer", "D6"],
      ["INV-003", "Still need 16,000", "D7"],
      ["INV-004", "18000 is my rate", "D6"],
      ["INV-004", "ok 14,000", "D3"],
      ["INV-005", "Can I keep exclusivity for 3 months?", "D2"],
      ["INV-006", "Happy to, but can you also reuse the content in paid ads?", "D2"],
      ["INV-007", "Not interested, thanks", "D8"],
      ["INV-008", "hmm, maybe", "D9"],
      ["INV-008", "let me see", "D10"],
      ["INV-009", "hmm, maybe", "D9"],
      ["INV-009", "Yes, 10,000 is fine", "D3"],
      ["INV-012", "Please stop emailing me", "D1"],
    ];
    for (const [id, text, rule] of steps) {
      const r = await reply(id, text);
      expect(r.status, `${id}: ${text}`).toBe(202);
      expect(r.body.rule, `${id}: ${text}`).toBe(rule);
    }

    await processEvent(db, runId, "INV-010", { type: "REMINDER_DUE" });
    await processEvent(db, runId, "INV-011", { type: "REMINDER_DUE" });
    expect((await reply("INV-011", "Yes")).body.rule).toBe("D3");
    await processEvent(db, runId, "INV-010", { type: "CUTOFF_DUE" });

    const late = await reply("INV-012", "Actually yes please");
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("INVITATION_CLOSED");

    const rows = (
      await db.query<{ invite_id: string; outcome: string; agreed_fee: number | null }>(
        `SELECT invite_id, outcome, agreed_fee FROM invitations WHERE run_id = $1 ORDER BY invite_id`,
        [runId],
      )
    ).rows.map((r) => `${r.invite_id} | ${r.outcome} | ${r.outcome === "CONFIRMED" ? r.agreed_fee : "-"}`);
    expect(rows).toEqual([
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

    const toOptOut = (await db.query(`SELECT kind FROM messages WHERE direction = 'OUT' AND invite_id = 'INV-012'`)).rows;
    expect(toOptOut).toEqual([{ kind: "INVITE" }]);
  });
});

describe("POST /api/replies: matching and errors", () => {
  it("matches by subject tag or sender address when invite_id is missing", async () => {
    const bySubject = await REPLY(new Request("http://x/api/replies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: email(0), subject: "Re: [INV-001] Collaboration invite", body: "Yes" }),
    }));
    expect(bySubject.status).toBe(202);
    expect((await bySubject.json()).invitation.invite_id).toBe("INV-001");

    const bySender = await REPLY(new Request("http://x/api/replies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: `Creator Two <${email(1)}>`, text: "Can you do 12k?" }),
    }));
    expect((await bySender.json()).invitation).toMatchObject({ invite_id: "INV-002", outcome: "CONFIRMED", agreed_fee: 12000 });
  });

  it("prefers the newest run when the same invite id exists in two uploads", async () => {
    const second = await upload();
    const r = await reply("INV-001", "Yes");
    expect(r.body.run_id).toBe(second);
  });

  it("drops a replayed webhook with the same message_id", async () => {
    const a = await reply("INV-003", "I charge 18,000", { message_id: "<abc@mail>" });
    const b = await reply("INV-003", "I charge 18,000", { message_id: "<abc@mail>" });
    expect(a.status).toBe(202);
    expect(b.status).toBe(200);
    expect(b.body.duplicate).toBe(true);
    const counters = (await db.query(`SELECT 1 FROM messages WHERE kind = 'COUNTER'`)).rows;
    expect(counters).toHaveLength(1);
  });

  it("ignores an out-of-office reply and keeps waiting", async () => {
    const r = await reply("INV-001", "Thanks for your email.", { subject: "Automatic reply: [INV-001] Collaboration invite" });
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ rule: "D11", invitation: { stage: "AWAITING_REPLY", outcome: null } });
  });

  it("returns 404, 400 and JSON errors, never a crash", async () => {
    expect((await reply("INV-999", "yes")).status).toBe(404);
    const noBody = await REPLY(new Request("http://x/api/replies", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ invite_id: "INV-001" }) }));
    expect(noBody.status).toBe(400);
    const badJson = await REPLY(new Request("http://x/api/replies", { method: "POST", headers: { "content-type": "application/json" }, body: "{nope" }));
    expect(badJson.status).toBe(400);
    const noTarget = await REPLY(new Request("http://x/api/replies", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "yes" }) }));
    expect((await noTarget.json()).code).toBe("NO_INVITATION");
  });
});
