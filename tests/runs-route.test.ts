import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { POST, GET as LIST } from "@/app/api/runs/route";
import { GET as GET_RUN } from "@/app/api/runs/[id]/route";
import { GET as GET_OUTBOX } from "@/app/api/runs/[id]/outbox/route";
import { useFreshTestDb, type Db } from "@/lib/db/client";
import { FILE_ERROR_SUBJECT } from "@/lib/mail/templates";
import { riya, standardWorkbook } from "./helpers/workbook";

const URL_ = "http://localhost/api/runs";
const template = () => new Uint8Array(readFileSync("tests/fixtures/template.xlsx"));
const params = (id: string) => ({ params: Promise.resolve({ id }) });

function multipart(bytes: Uint8Array, extra: Record<string, string> = {}, field = "file") {
  const fd = new FormData();
  fd.append(field, new File([new Uint8Array(bytes)], "upload.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  return new Request(URL_, { method: "POST", body: fd });
}

let db: Db;
const outbox = async () =>
  (await db.query<{ to_addr: string; subject: string; kind: string; body_text: string; status: string; invite_id: string | null }>(
    `SELECT to_addr, subject, kind, body_text, status, invite_id FROM messages WHERE direction = 'OUT' ORDER BY id`,
  )).rows;

beforeEach(async () => {
  process.env.DRY_RUN = "true";
  delete process.env.REPLY_DOMAIN;
  db = await useFreshTestDb();
});

describe("POST /api/runs: valid file", () => {
  it("creates a run, sends exactly one invitation per row at the standard fee, and returns 201", async () => {
    const res = await POST(multipart(template(), { timing: '{"reminder_after_s":20}' }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.status).toBe("RUNNING");
    expect(body.timing).toMatchObject({ reminder_after_s: 20, final_after_s: 2400, hard_stop_s: 6300 });
    expect(body.invitations).toEqual([
      { invite_id: "INV-001", creator_id: "C001", stage: "AWAITING_REPLY", outcome: null, offered_fee: 10000 },
    ]);
    const deadline = new Date(body.deadline_at).getTime() - Date.now();
    expect(deadline).toBeGreaterThan(7190_000);
    expect(deadline).toBeLessThanOrEqual(7200_000);

    const sent = await outbox();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to_addr: "riya.kapoor@example.com",
      subject: "[INV-001] Collaboration invite: Glow Serum Launch",
      kind: "INVITE",
      status: "DRY_RUN",
      invite_id: "INV-001",
    });
    expect(sent[0].body_text).toContain("Hi Riya,");
    expect(sent[0].body_text).toContain("What we need: 1 Reel and 2 Stories");
    expect(sent[0].body_text).toContain("Post by: 2026-12-15");
    expect(sent[0].body_text).toContain("Fee: INR 10,000");
    expect(sent[0].body_text).toContain("ASCI");

    const timers = (await db.query<{ type: string; invite_id: string }>(`SELECT type, invite_id FROM timers ORDER BY type`)).rows;
    expect(timers).toEqual([
      { type: "HARD_STOP", invite_id: "*" },
      { type: "REMINDER", invite_id: "INV-001" },
    ]);
  });

  it("GET /api/runs/{id} returns counts and per-invitation fields; re-reading never re-sends", async () => {
    const created = await (await POST(multipart(template()))).json();
    for (let i = 0; i < 3; i++) await GET_RUN(new Request(`${URL_}/${created.run_id}`), params(created.run_id));
    const res = await GET_RUN(new Request(`${URL_}/${created.run_id}`), params(created.run_id));
    expect(res.status).toBe(200);
    const view = await res.json();
    expect(view.counts).toEqual({ OPEN: 1, CONFIRMED: 0, DECLINED: 0, NO_RESPONSE: 0, ESCALATED: 0 });
    expect(view.invitations[0]).toMatchObject({
      invite_id: "INV-001",
      creator_id: "C001",
      stage: "AWAITING_REPLY",
      outcome: null,
      agreed_fee: null,
      reminder_count: 0,
      clarification_count: 0,
      counter_count: 0,
      do_not_contact: false,
      escalation_reason: null,
    });
    expect(view.events.map((e: { type: string }) => e.type)).toEqual(["RUN_CREATED", "EMAIL_COMPOSED", "INVITE_SENT"]);
    expect(await outbox()).toHaveLength(1);
  });

  it("GET /api/runs/{id}/outbox lists the invitation; unknown ids give 404 JSON", async () => {
    const created = await (await POST(multipart(template()))).json();
    const res = await GET_OUTBOX(new Request("http://localhost/x"), params(created.run_id));
    const body = await res.json();
    expect(body.messages).toEqual([expect.objectContaining({ kind: "INVITE", to: "riya.kapoor@example.com", direction: "OUT" })]);

    const missing = await GET_RUN(new Request("http://localhost/x"), params("nope"));
    expect(missing.status).toBe(404);
    expect((await missing.json()).code).toBe("RUN_NOT_FOUND");
    expect((await GET_OUTBOX(new Request("http://localhost/x"), params("nope"))).status).toBe(404);
  });

  it("sends one invite per row for a multi-creator file, with per-creator fees", async () => {
    const bytes = standardWorkbook(
      [riya, ["C002", "Aman Shah", "aman@example.com", "Skin", 20000, 25000]],
      [
        ["INV-001", "C001", "Glow", "1 Reel", "2026-12-15", "m@example.com"],
        ["INV-002", "C002", "Glow", "1 Reel", "2026-12-15", "m@example.com"],
        ["INV-003", "C001", "Night Cream", "2 Stories", "2026-12-20", "m@example.com"],
      ],
    );
    const res = await POST(multipart(bytes));
    expect(res.status).toBe(201);
    const sent = await outbox();
    expect(sent.map((m) => [m.invite_id, m.to_addr])).toEqual([
      ["INV-001", "riya.kapoor@example.com"],
      ["INV-002", "aman@example.com"],
      ["INV-003", "riya.kapoor@example.com"],
    ]);
    expect(sent[1].body_text).toContain("Fee: INR 20,000");
  });

  it("accepts any single file field name, JSON base64 and a raw body", async () => {
    expect((await POST(multipart(template(), {}, "workbook"))).status).toBe(201);
    const viaJson = await POST(new Request(URL_, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file_base64: Buffer.from(template()).toString("base64"), filename: "t.xlsx", timing: { hard_stop_s: 60 } }),
    }));
    expect(viaJson.status).toBe(201);
    expect((await viaJson.json()).timing.hard_stop_s).toBe(60);
    const raw = await POST(new Request(URL_, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: template() }));
    expect(raw.status).toBe(201);
  });

  it("lists runs newest first, with outcome counts and a limit", async () => {
    await POST(multipart(template()));
    await POST(multipart(new TextEncoder().encode("nope")));
    const body = await (await LIST(new Request("http://localhost/api/runs"))).json();
    expect(body.runs.map((r: { status: string }) => r.status)).toEqual(["REJECTED", "RUNNING"]);
    expect(body.runs[1]).toMatchObject({ invitations: 1, open: 1, confirmed: 0, declined: 0, no_response: 0, escalated: 0, agreed_total: 0 });
    const one = await (await LIST(new Request("http://localhost/api/runs?limit=1"))).json();
    expect(one.runs).toHaveLength(1);
  });
});

describe("POST /api/runs: rejected file", () => {
  it("422 with the exact shape, a manager email, zero creator emails, and a REJECTED run on record", async () => {
    const bytes = standardWorkbook([riya], [
      ["INV-001", "C001", "Glow", "1 Reel", "2026-12-15", "manager@example.com"],
      ["INV-002", "C009", "Glow", "1 Reel", "2026-12-15", "manager@example.com"],
      ["INV-003", "C001", "Glow", "1 Reel", "2026-12-15", ""],
    ]);
    const res = await POST(multipart(bytes));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body).toEqual({
      status: "REJECTED",
      run_id: expect.any(String),
      errors: [
        { code: "UNKNOWN_CREATOR", sheet: "Invitations", row: 3, field: "creator_id", message: "INV-002 refers to C009, which is not on the Creators sheet" },
        { code: "NO_MANAGER_EMAIL", sheet: "Invitations", row: 4, field: "manager_email", message: "INV-003 has no manager email" },
      ],
      creator_emails_sent: 0,
      manager_notified: ["manager@example.com"],
    });

    const sent = await outbox();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to_addr: "manager@example.com", subject: FILE_ERROR_SUBJECT, kind: "FILE_ERROR" });
    expect(sent[0].body_text).toContain("1. Invitations, row 3, creator_id: INV-002 refers to C009, which is not on the Creators sheet");
    expect(sent[0].body_text).toContain("2. Invitations, row 4, manager_email: INV-003 has no manager email");

    expect((await db.query(`SELECT 1 FROM invitations`)).rows).toHaveLength(0);
    const view = await (await GET_RUN(new Request("http://localhost/x"), params(body.run_id))).json();
    expect(view.status).toBe("REJECTED");
    expect(view.errors).toHaveLength(2);
  });

  it("422 FILE_UNREADABLE for a non-Excel upload, with no email at all", async () => {
    const res = await POST(multipart(new TextEncoder().encode("hello")));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.errors[0].code).toBe("FILE_UNREADABLE");
    expect(body.manager_notified).toEqual([]);
    expect(await outbox()).toHaveLength(0);
  });

  it("400 JSON errors for missing file, bad JSON and bad timing", async () => {
    const empty = await POST(new Request(URL_, { method: "POST" }));
    expect(empty.status).toBe(400);
    expect((await empty.json()).code).toBe("NO_FILE");

    const badJson = await POST(new Request(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" }));
    expect((await badJson.json()).code).toBe("BAD_JSON");

    for (const t of ["not json", '{"reminder_after_s": -5}', '{"final_after_s": "soon"}']) {
      const r = await POST(multipart(template(), { timing: t }));
      expect(r.status, t).toBe(400);
      expect((await r.json()).code).toBe("BAD_TIMING");
    }
    expect(await outbox()).toHaveLength(0);
  });
});
