/** GET /api/runs/{id}/check: the invariant checker exposed over HTTP. */
import { describe, it, expect, beforeEach } from "vitest";
import { POST as UPLOAD } from "@/app/api/runs/route";
import { POST as REPLY } from "@/app/api/replies/route";
import { GET as CHECK } from "@/app/api/runs/[id]/check/route";
import { useFreshTestDb } from "@/lib/db/client";
import { INVARIANTS } from "@/lib/testing/invariants";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "./helpers/workbook";

beforeEach(async () => {
  delete process.env.RESEND_API_KEY;
  await useFreshTestDb();
});

async function upload(rows: unknown[][]) {
  const bytes = makeWorkbook({
    Creators: [CREATOR_HEADER, ["C1", "Riya", "riya@example.com", "Skincare", 10000, 14000]],
    Invitations: [INVITE_HEADER, ...rows],
  });
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], "c.xlsx"));
  const res = await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }));
  return (await res.json()).run_id as string;
}

const check = async (id: string) => {
  const res = await CHECK(new Request(`http://localhost/api/runs/${id}/check`), { params: Promise.resolve({ id }) });
  return { status: res.status, body: await res.json() };
};

describe("GET /api/runs/{id}/check", () => {
  it("reports ok for a completed run and lists what it checked", async () => {
    const id = await upload([["INV-001", "C1", "Glow Serum Launch", "1 Reel", "2026-12-15", "manager@example.com"]]);
    const r = await REPLY(
      new Request("http://localhost/api/replies", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ run_id: id, invite_id: "INV-001", from: "riya@example.com", body: "Yes, happy to do it" }),
      }),
    );
    expect(r.status).toBe(202);
    const { status, body } = await check(id);
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: "COMPLETE", ok: true, violations: [] });
    expect(body.checked).toEqual(INVARIANTS);
  });

  it("reports ok for a rejected file (no creator mail)", async () => {
    const id = await upload([["INV-001", "C9", "Glow Serum Launch", "1 Reel", "2026-12-15", "manager@example.com"]]);
    const { body } = await check(id);
    expect(body).toMatchObject({ status: "REJECTED", ok: true });
  });

  it("404s an unknown run", async () => {
    expect((await check("00000000-0000-0000-0000-000000000000")).status).toBe(404);
  });
});
