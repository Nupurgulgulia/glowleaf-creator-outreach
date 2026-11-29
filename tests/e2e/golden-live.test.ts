/**
 * The golden run against a deployed app with real 20-second waits. Skipped unless E2E_BASE_URL is set:
 *   E2E_BASE_URL=https://glowleaf-creator-outreach-rho.vercel.app npm run test:live
 * Polling GET /api/runs/{id} is what advances the timers, exactly as a grading script would.
 */
import { describe, it, expect } from "vitest";
import { checkInvariants } from "@/lib/testing/invariants";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "../helpers/workbook";

const BASE = process.env.E2E_BASE_URL?.replace(/\/$/, "");
const ids = Array.from({ length: 12 }, (_, i) => `INV-${String(i + 1).padStart(3, "0")}`);
const email = (i: number) => `creator${i + 1}@example.com`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!BASE)("live golden run", () => {
  it("closes all twelve with the exact summary inside the waits", { timeout: 240_000 }, async () => {
    const bytes = makeWorkbook({
      Creators: [CREATOR_HEADER, ...ids.map((_, i) => [`C${i + 1}`, `Creator ${i + 1}`, email(i), "Skincare", 10000, 14000])],
      Invitations: [INVITE_HEADER, ...ids.map((id, i) => [id, `C${i + 1}`, "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", "manager@example.com"])],
    });
    const fd = new FormData();
    fd.append("file", new File([new Uint8Array(bytes)], "golden-live.xlsx"));
    fd.append("timing", JSON.stringify({ reminder_after_s: 20, final_after_s: 20, hard_stop_s: 180 }));
    const up = await fetch(`${BASE}/api/runs`, { method: "POST", body: fd });
    expect(up.status).toBe(201);
    const { run_id } = await up.json();

    const reply = async (id: string, body: string) => {
      const r = await fetch(`${BASE}/api/replies`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ run_id, invite_id: id, from: email(ids.indexOf(id)), body }),
      });
      expect(r.status, `${id}: ${body}`).toBe(202);
    };
    for (const [id, text] of [
      ["INV-001", "Yes, happy to do it"],
      ["INV-002", "Can you do 12k?"],
      ["INV-003", "I charge 18,000, I have 200k followers"],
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
    ]) await reply(id, text);

    // Wait for the reminder to INV-011, then answer it.
    let view: any;
    for (let i = 0; i < 40; i++) {
      view = await (await fetch(`${BASE}/api/runs/${run_id}`)).json();
      if (view.invitations.find((x: any) => x.invite_id === "INV-011").reminder_count === 1) break;
      await sleep(3000);
    }
    await reply("INV-011", "Yes");

    for (let i = 0; i < 40 && view.status !== "COMPLETE"; i++) {
      await sleep(3000);
      view = await (await fetch(`${BASE}/api/runs/${run_id}`)).json();
    }
    expect(view.status).toBe("COMPLETE");
    const outbox = (await (await fetch(`${BASE}/api/runs/${run_id}/outbox`)).json()).messages;
    expect(checkInvariants(view, outbox)).toEqual([]);
    expect(outbox.find((m: any) => m.kind === "SUMMARY").body).toBe(
      "INV-001 | CONFIRMED | 10000\nINV-002 | CONFIRMED | 12000\nINV-003 | DECLINED | -\nINV-004 | CONFIRMED | 14000\nINV-005 | ESCALATED | -\nINV-006 | ESCALATED | -\nINV-007 | DECLINED | -\nINV-008 | DECLINED | -\nINV-009 | CONFIRMED | 10000\nINV-010 | NO_RESPONSE | -\nINV-011 | CONFIRMED | 10000\nINV-012 | DECLINED | -",
    );
    console.log(`live run ${run_id} complete in ${Math.round((new Date(view.summary_sent_at).getTime() - new Date(view.created_at).getTime()) / 1000)}s`);
  });
});
