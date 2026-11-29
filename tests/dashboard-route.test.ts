/** GET /api/dashboard: the data behind the dashboard charts. */
import { describe, it, expect, beforeEach } from "vitest";
import { POST as UPLOAD } from "@/app/api/runs/route";
import { POST as REPLY } from "@/app/api/replies/route";
import { GET as DASH } from "@/app/api/dashboard/route";
import { useFreshTestDb } from "@/lib/db/client";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "./helpers/workbook";

beforeEach(async () => {
  delete process.env.RESEND_API_KEY;
  await useFreshTestDb();
});

describe("GET /api/dashboard", () => {
  it("returns runs with counts, one row per invitation with its closing rule, and email counts", async () => {
    const bytes = makeWorkbook({
      Creators: [CREATOR_HEADER, ["C1", "Riya", "riya@example.com", "Skincare", 10000, 14000], ["C2", "Aman", "aman@example.com", "Skincare", 10000, 14000]],
      Invitations: [INVITE_HEADER, ["INV-001", "C1", "Glow", "1 Reel", "2026-12-15", "m@example.com"], ["INV-002", "C2", "Glow", "1 Reel", "2026-12-15", "m@example.com"]],
    });
    const fd = new FormData();
    fd.append("file", new File([new Uint8Array(bytes)], "d.xlsx"));
    const run_id = (await (await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }))).json()).run_id;
    await REPLY(
      new Request("http://localhost/api/replies", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ run_id, invite_id: "INV-001", from: "riya@example.com", body: "Can you do 12k?" }),
      }),
    );

    const res = await DASH();
    expect(res.status).toBe(200);
    const d = await res.json();
    expect(d.runs[0]).toMatchObject({ id: run_id, invitations: 2, confirmed: 1, open: 1, agreed_total: 12000 });
    const riya = d.invitations.find((i: { invite_id: string }) => i.invite_id === "INV-001");
    expect(riya).toMatchObject({ creator_name: "Riya", outcome: "CONFIRMED", agreed_fee: 12000, rule: "D5", replied: true, standard_fee: 10000, max_fee: 14000 });
    expect(riya.closed_at).toBeTruthy();
    const aman = d.invitations.find((i: { invite_id: string }) => i.invite_id === "INV-002");
    expect(aman).toMatchObject({ outcome: null, replied: false, closed_at: null });
    const invites = d.emails.filter((e: { kind: string }) => e.kind === "INVITE").reduce((a: number, e: { n: number }) => a + e.n, 0);
    expect(invites).toBe(2);
  });
});
