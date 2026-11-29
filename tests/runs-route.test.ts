import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { POST } from "@/app/api/runs/route";
import { clearMemoryOutbox, getMemoryOutbox } from "@/lib/mail/sender";
import { FILE_ERROR_SUBJECT } from "@/lib/mail/templates";
import { riya, standardWorkbook } from "./helpers/workbook";

const URL_ = "http://localhost/api/runs";
const template = () => new Uint8Array(readFileSync("tests/fixtures/template.xlsx"));

function multipart(bytes: Uint8Array, extra: Record<string, string> = {}, field = "file") {
  const fd = new FormData();
  fd.append(field, new File([new Uint8Array(bytes)],"upload.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  return new Request(URL_, { method: "POST", body: fd });
}

beforeEach(() => {
  process.env.DRY_RUN = "true";
  clearMemoryOutbox();
});

describe("POST /api/runs (intake)", () => {
  it("accepts the template via multipart and contacts nobody yet", async () => {
    const res = await POST(multipart(template(), { timing: '{"reminder_after_s":20}' }));
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.status).toBe("VALIDATED");
    expect(body.invitations).toEqual([expect.objectContaining({ invite_id: "INV-001", creator_id: "C001" })]);
    expect(getMemoryOutbox()).toHaveLength(0);
  });

  it("accepts any single file field name", async () => {
    const res = await POST(multipart(template(), {}, "workbook"));
    expect(res.status).toBe(202);
  });

  it("accepts JSON with a base64 file", async () => {
    const res = await POST(new Request(URL_, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file_base64: Buffer.from(template()).toString("base64"), filename: "t.xlsx" }),
    }));
    expect(res.status).toBe(202);
  });

  it("accepts a raw xlsx body", async () => {
    const res = await POST(new Request(URL_, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: template() }));
    expect(res.status).toBe(202);
  });

  it("422 with the exact shape, a manager email, and zero creator emails", async () => {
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
      errors: [
        { code: "UNKNOWN_CREATOR", sheet: "Invitations", row: 3, field: "creator_id", message: "INV-002 refers to C009, which is not on the Creators sheet" },
        { code: "NO_MANAGER_EMAIL", sheet: "Invitations", row: 4, field: "manager_email", message: "INV-003 has no manager email" },
      ],
      creator_emails_sent: 0,
      manager_notified: ["manager@example.com"],
    });

    const outbox = getMemoryOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ to: "manager@example.com", subject: FILE_ERROR_SUBJECT, kind: "FILE_ERROR" });
    expect(outbox[0].text).toContain("1. Invitations, row 3, creator_id: INV-002 refers to C009, which is not on the Creators sheet");
    expect(outbox[0].text).toContain("2. Invitations, row 4, manager_email: INV-003 has no manager email");
    expect(outbox.some((m) => m.to === "riya.kapoor@example.com")).toBe(false);
  });

  it("422 FILE_UNREADABLE for a non-Excel upload, with no email at all", async () => {
    const res = await POST(multipart(new TextEncoder().encode("hello")));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.errors[0].code).toBe("FILE_UNREADABLE");
    expect(body.manager_notified).toEqual([]);
    expect(getMemoryOutbox()).toHaveLength(0);
  });

  it("400 JSON errors for missing file, bad JSON and bad timing", async () => {
    const empty = await POST(new Request(URL_, { method: "POST" }));
    expect(empty.status).toBe(400);
    expect((await empty.json()).code).toBe("NO_FILE");

    const badJson = await POST(new Request(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" }));
    expect(badJson.status).toBe(400);
    expect((await badJson.json()).code).toBe("BAD_JSON");

    const badTiming = await POST(multipart(template(), { timing: "not json" }));
    expect(badTiming.status).toBe(400);
    expect((await badTiming.json()).code).toBe("BAD_TIMING");
  });
});
