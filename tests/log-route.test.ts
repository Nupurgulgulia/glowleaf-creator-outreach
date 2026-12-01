/** Conversation log: GET /api/runs/{id}/log and /api/runs/{id}/invitations/{invite_id}/log in json, csv and txt. */
import { describe, it, expect, beforeEach } from "vitest";
import { POST as UPLOAD } from "@/app/api/runs/route";
import { POST as REPLY } from "@/app/api/replies/route";
import { GET as RUN_LOG } from "@/app/api/runs/[id]/log/route";
import { GET as INVITE_LOG } from "@/app/api/runs/[id]/invitations/[inviteId]/log/route";
import { getDb, useFreshTestDb } from "@/lib/db/client";
import { filterEntries, istTime, toCsv, type RunLog } from "@/lib/runs/log";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "./helpers/workbook";

beforeEach(async () => {
  delete process.env.RESEND_API_KEY;
  await useFreshTestDb();
});

async function upload() {
  const bytes = makeWorkbook({
    Creators: [CREATOR_HEADER, ["C1", "Riya", "riya@example.com", "Skincare", 10000, 14000], ["C2", "Kabir", "kabir@example.com", "Beauty", 12000, 15000]],
    Invitations: [
      INVITE_HEADER,
      ["INV-001", "C1", "Glow Serum Launch", "1 Reel", "2026-12-15", "manager@example.com"],
      ["INV-002", "C2", "Glow Serum Launch", "1 Reel", "2026-12-15", "manager@example.com"],
    ],
  });
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], "c.xlsx"));
  const res = await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }));
  return (await res.json()).run_id as string;
}

const reply = (id: string, invite: string, from: string, body: string) =>
  REPLY(new Request("http://localhost/api/replies", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run_id: id, invite_id: invite, from, body }) }));

const runLog = (id: string, qs = "") => RUN_LOG(new Request(`http://localhost/api/runs/${id}/log${qs}`), { params: Promise.resolve({ id }) });
const inviteLog = (id: string, inviteId: string, qs = "") =>
  INVITE_LOG(new Request(`http://localhost/api/runs/${id}/invitations/${inviteId}/log${qs}`), { params: Promise.resolve({ id, inviteId }) });

describe("conversation log", () => {
  it("merges emails and decisions in order, with IST and UTC times", async () => {
    const id = await upload();
    expect((await reply(id, "INV-001", "riya@example.com", "I'd do it for 13,000")).status).toBe(202);
    const res = await runLog(id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBeNull();
    const log = (await res.json()) as RunLog;

    expect(log.entries.map((e) => e.n)).toEqual(log.entries.map((_, i) => i + 1));
    const times = log.entries.map((e) => e.at);
    expect([...times].sort()).toEqual(times);
    for (const e of log.entries) expect(e.at_ist).toBe(istTime(e.at));
    expect(istTime("2026-12-01T08:35:09.000Z")).toBe("2026-12-01 14:05:09 IST");

    const kinds = log.entries.map((e) => `${e.direction}:${e.kind}`);
    expect(kinds).toContain("system:file");
    expect(kinds.filter((k) => k === "sent:invite")).toHaveLength(2);
    expect(kinds).toContain("received:reply");
    expect(kinds).toContain("system:decision");

    // The reply is followed by what the app understood and the rule it applied.
    const replyAt = log.entries.findIndex((e) => e.direction === "received");
    const after = log.entries.slice(replyAt);
    const understood = after.find((e) => e.type === "REPLY_CLASSIFIED")!;
    expect(understood.summary).toMatch(/intent COUNTER_FEE, fee INR 13,000/);
    const decision = after.find((e) => e.type === "DECISION")!;
    expect(decision.rule).toBeTruthy();
    expect(log.entries.find((e) => e.direction === "received")!.email?.body).toContain("13,000");
    expect(log.invitations.find((i) => i.invite_id === "INV-001")).toMatchObject({ creator: "Riya" });
  });

  it("reads in the order things happened: reply, understood, decided, written, sent, closed", async () => {
    const id = await upload();
    await reply(id, "INV-001", "riya@example.com", "Yes, happy to do it");
    const log = (await (await inviteLog(id, "INV-001")).json()) as RunLog;
    const from = log.entries.findIndex((e) => e.direction === "received");
    const steps = log.entries.slice(from).map((e) => (e.email ? `${e.direction}:${e.kind}` : e.type));
    expect(steps).toEqual(["received:reply", "REPLY_CLASSIFIED", "DECISION", "EMAIL_COMPOSED", "sent:confirm", "CLOSED_CONFIRMED"]);
    expect(log.entries[from].summary).toBe(`Reply from riya@example.com: “Yes, happy to do it”`);
    // The invitation itself: written, sent, then logged as sent.
    expect(log.entries.slice(0, 3).map((e) => (e.email ? `${e.direction}:${e.kind}` : e.type))).toEqual(["EMAIL_COMPOSED", "sent:invite", "INVITE_SENT"]);
  });

  it("puts a sent email after the step that wrote it even when it was stamped with the transaction start (older runs)", async () => {
    const id = await upload();
    await reply(id, "INV-001", "riya@example.com", "Yes, happy to do it");
    const db = await getDb();
    // Simulate a pre-step-9 row: the confirm email stamped at the moment the reply arrived.
    await db.query(
      `UPDATE messages SET created_at = (SELECT created_at FROM messages WHERE run_id = $1 AND direction = 'IN') WHERE run_id = $1 AND kind = 'CONFIRM'`,
      [id],
    );
    const log = (await (await inviteLog(id, "INV-001")).json()) as RunLog;
    const from = log.entries.findIndex((e) => e.direction === "received");
    const steps = log.entries.slice(from).map((e) => (e.email ? `${e.direction}:${e.kind}` : e.type));
    expect(steps).toEqual(["received:reply", "REPLY_CLASSIFIED", "DECISION", "EMAIL_COMPOSED", "sent:confirm", "CLOSED_CONFIRMED"]);
  });

  it("one invitation's log only has that conversation; unknown ids are 404", async () => {
    const id = await upload();
    await reply(id, "INV-002", "kabir@example.com", "Yes, happy to do it");
    const log = (await (await inviteLog(id, "INV-002")).json()) as RunLog;
    expect(log.invite_id).toBe("INV-002");
    expect(log.entries.length).toBeGreaterThan(3);
    expect(log.entries.every((e) => e.invite_id === "INV-002")).toBe(true);
    expect(log.invitations).toHaveLength(1);
    expect(log.invitations[0]).toMatchObject({ outcome: "CONFIRMED", agreed_fee: 12000 });

    expect((await inviteLog(id, "INV-999")).status).toBe(404);
    expect((await runLog("00000000-0000-0000-0000-000000000000")).status).toBe(404);
    expect((await runLog(id, "?format=xml")).status).toBe(400);
  });

  it("downloads CSV and a readable text transcript", async () => {
    const id = await upload();
    await reply(id, "INV-001", "riya@example.com", "Yes, happy to do it");

    const csv = await runLog(id, "?format=csv");
    expect(csv.headers.get("content-type")).toMatch(/text\/csv/);
    expect(csv.headers.get("content-disposition")).toMatch(/attachment; filename="glowleaf-run-[0-9a-f]{8}-log\.csv"/);
    const bytes = new Uint8Array(await csv.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM so Excel reads \u20B9 and names correctly
    const text = new TextDecoder().decode(bytes);
    expect(text.split("\r\n")[0]).toBe("n,time_utc,time_ist,invite_id,creator,direction,kind,type,rule,outcome,summary,from,to,subject,body,status,details_json");
    expect(text).toContain("received,reply,EMAIL_RECEIVED");

    const txt = await inviteLog(id, "INV-001", "?format=txt");
    expect(txt.headers.get("content-disposition")).toMatch(/-INV-001-log\.txt"/);
    const t = await txt.text();
    expect(t).toMatch(/^GLOWLEAF CREATOR OUTREACH · CONVERSATION LOG/);
    expect(t).toContain("Invitation INV-001 · Riya <riya@example.com>");
    expect(t).toMatch(/\d\d:\d\d:\d\d IST \(\d\d:\d\d:\d\d UTC\)  #\d+  INV-001 Riya  RECEIVED reply/);
    expect(t).toContain("    | Yes, happy to do it");
    expect(t).toMatch(/SENT confirm/);

    const json = await runLog(id, "?format=json&download=1");
    expect(json.headers.get("content-disposition")).toMatch(/\.json"/);
  });

  it("filters like the page, and CSV cells cannot run as spreadsheet formulas", async () => {
    const id = await upload();
    await reply(id, "INV-001", "riya@example.com", "=HYPERLINK(\"http://evil\") yes");
    const log = (await (await runLog(id)).json()) as RunLog;
    expect(filterEntries(log.entries, { direction: "received" }).every((e) => e.direction === "received")).toBe(true);
    expect(filterEntries(log.entries, { creator: "Kabir" }).every((e) => e.invite_id === "INV-002")).toBe(true);
    expect(filterEntries(log.entries, { q: "hyperlink" }).length).toBeGreaterThan(0);
    const viaApi = (await (await runLog(id, "?direction=sent&kind=invite")).json()) as RunLog;
    expect(viaApi.entries.map((e) => e.kind)).toEqual(["invite", "invite"]);

    const csv = toCsv(log);
    expect(csv).not.toMatch(/,"?=HYPERLINK/);
    expect(csv).toContain(`'=HYPERLINK`);
  });

  it("is kept after the run completes and events stay append-only", async () => {
    const id = await upload();
    await reply(id, "INV-001", "riya@example.com", "Yes");
    await reply(id, "INV-002", "kabir@example.com", "No thanks, not interested");
    const log = (await (await runLog(id)).json()) as RunLog;
    expect(log.status).toBe("COMPLETE");
    expect(log.entries.some((e) => e.kind === "summary")).toBe(true);
    const db = await getDb();
    await expect(db.query(`DELETE FROM events WHERE run_id = $1`, [id])).rejects.toThrow(/append-only/);
  });
});
