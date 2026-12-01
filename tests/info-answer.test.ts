/** v3 end to end: factual questions get an answer from the brief (max 2), new off-brief categories escalate with a category. */
import { describe, it, expect, beforeEach } from "vitest";
import { POST as UPLOAD } from "@/app/api/runs/route";
import { POST as REPLY } from "@/app/api/replies/route";
import { useFreshTestDb, type Db } from "@/lib/db/client";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "./helpers/workbook";

let db: Db;
let runId: string;

beforeEach(async () => {
  delete process.env.RESEND_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  db = await useFreshTestDb();
  const bytes = makeWorkbook({
    Creators: [CREATOR_HEADER, ["C1", "Riya", "riya@example.com", "Skincare", 10000, 14000], ["C2", "Dev", "dev@example.com", "Skincare", 10000, 14000]],
    Invitations: [INVITE_HEADER, ["INV-001", "C1", "Glow", "1 Reel and 2 Stories", "2026-12-15", "m@example.com"], ["INV-002", "C2", "Glow", "1 Reel", "2026-12-15", "m@example.com"]],
  });
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], "q.xlsx"));
  runId = (await (await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }))).json()).run_id;
});

const reply = async (invite_id: string, from: string, body: string) =>
  (await REPLY(new Request("http://localhost/api/replies", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run_id: runId, invite_id, from, body }) }))).json();
const row = async (inv: string) =>
  (await db.query<Record<string, unknown>>(`SELECT stage, outcome, info_answer_count, clarification_count, escalation_category FROM invitations WHERE run_id=$1 AND invite_id=$2`, [runId, inv])).rows[0];

describe("info answers", () => {
  it("answers two factual questions from the brief, keeps waiting, then treats a third as unclear", async () => {
    const r1 = await reply("INV-001", "riya@example.com", "When do you need the post to go live?");
    expect(r1).toMatchObject({ rule: "D15", emails_sent: ["INFO_ANSWER"] });
    expect(await row("INV-001")).toMatchObject({ stage: "AWAITING_REPLY", outcome: null, info_answer_count: 1 });
    const mail = (await db.query<{ body_text: string; subject: string }>(`SELECT body_text, subject FROM messages WHERE run_id=$1 AND kind='INFO_ANSWER'`, [runId])).rows[0];
    expect(mail.subject).toBe("[INV-001] Re: Glow");
    expect(mail.body_text).toContain("2026-12-15");
    expect(mail.body_text).toContain("INR 10,000");
    expect(mail.body_text).not.toMatch(/14,000|max/i);

    await reply("INV-001", "riya@example.com", "How many stories do you need?");
    expect(await row("INV-001")).toMatchObject({ info_answer_count: 2 });
    const r3 = await reply("INV-001", "riya@example.com", "What is the product exactly?");
    expect(r3).toMatchObject({ rule: "D9", emails_sent: ["CLARIFY"] });
    const answers = (await db.query(`SELECT 1 FROM messages WHERE run_id=$1 AND kind='INFO_ANSWER'`, [runId])).rows;
    expect(answers).toHaveLength(2);

    const decision = (await db.query<{ payload: { contract: { action: string; allowed_amounts: number[] } } }>(`SELECT payload FROM events WHERE run_id=$1 AND type='DECISION' AND rule='D15' LIMIT 1`, [runId])).rows[0];
    expect(decision.payload.contract).toMatchObject({ action: "INFO_ANSWER", allowed_amounts: [10000] });
  });

  it("a payment-advance request escalates with its category", async () => {
    const r = await reply("INV-002", "dev@example.com", "Sounds good, but I need a 50% advance before I shoot.");
    expect(r.invitation.outcome).toBe("ESCALATED");
    expect(await row("INV-002")).toMatchObject({ escalation_category: "payment_advance" });
  });
});
