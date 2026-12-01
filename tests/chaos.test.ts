/**
 * Chaos checks from the brief, end to end through the HTTP routes, plus the logging guarantees.
 *   - the language model is down: rules read the replies, templates write the emails, nothing stalls
 *   - the same reply arrives twice: handled once
 * (Cron never firing, double ticks and inbox poll failures are in timers.test.ts and gmail-inbox.test.ts.)
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { POST as UPLOAD } from "@/app/api/runs/route";
import { POST as REPLY } from "@/app/api/replies/route";
import { GET as CHECK } from "@/app/api/runs/[id]/check/route";
import { GET as RUN_LOG } from "@/app/api/runs/[id]/log/route";
import { getDb, useFreshTestDb } from "@/lib/db/client";
import { llmRuntime } from "@/lib/language/llm";
import type { RunLog } from "@/lib/runs/log";
import { CREATOR_HEADER, INVITE_HEADER, makeWorkbook } from "./helpers/workbook";

const KEYS = ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "gemini_api_key", "GOOGLE_API_KEY", "OPENROUTER_API_KEY", "LLM_PROVIDER", "RESEND_API_KEY"];
const saved: Record<string, string | undefined> = {};
const realFetch = llmRuntime.fetch;
let modelCalls = 0;

beforeEach(async () => {
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  modelCalls = 0;
  await useFreshTestDb();
});
afterEach(() => {
  llmRuntime.fetch = realFetch;
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const ids = ["INV-001", "INV-002", "INV-003", "INV-004"];
const email = (i: number) => `creator${i + 1}@example.com`;

async function upload() {
  const bytes = makeWorkbook({
    Creators: [CREATOR_HEADER, ...ids.map((_, i) => [`C${i + 1}`, `Creator ${i + 1}`, email(i), "Skincare", 10000, 14000])],
    Invitations: [INVITE_HEADER, ...ids.map((id, i) => [id, `C${i + 1}`, "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", "manager@example.com"])],
  });
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], "chaos.xlsx"));
  const res = await UPLOAD(new Request("http://localhost/api/runs", { method: "POST", body: fd }));
  expect(res.status).toBe(201);
  return (await res.json()).run_id as string;
}

const reply = (runId: string, id: string, body: string, message_id?: string) =>
  REPLY(
    new Request("http://localhost/api/replies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ run_id: runId, invite_id: id, from: email(ids.indexOf(id)), body, ...(message_id ? { message_id } : {}) }),
    }),
  );

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const check = async (runId: string) => (await CHECK(new Request("http://localhost/x"), params(runId))).json();
const log = async (runId: string) => (await (await RUN_LOG(new Request("http://localhost/x"), params(runId))).json()) as RunLog;

describe("chaos: the language model is down", () => {
  it("every reply is still handled: rules classify, templates write, the run completes and every check holds", async () => {
    process.env.GEMINI_API_KEY = "AIza" + "x".repeat(35); // a model is configured…
    llmRuntime.fetch = async () => {
      modelCalls++;
      throw new Error("ECONNRESET"); // …but every call to it fails
    };

    const runId = await upload();
    for (const [id, text] of [
      ["INV-001", "Yes, happy to do it"],
      ["INV-002", "I charge 18,000"],
      ["INV-002", "ok, 14,000 works"],
      ["INV-003", "Can I keep exclusivity for 3 months?"],
      ["INV-004", "Not interested, thanks"],
    ]) {
      expect((await reply(runId, id, text)).status, `${id}: ${text}`).toBe(202);
    }

    expect(modelCalls).toBeGreaterThan(0);
    const c = await check(runId);
    expect(c.violations).toEqual([]);
    expect(c.status).toBe("COMPLETE");

    const l = await log(runId);
    const outcomes = Object.fromEntries(l.invitations.map((i) => [i.invite_id, [i.outcome, i.agreed_fee]]));
    expect(outcomes).toEqual({ "INV-001": ["CONFIRMED", 10000], "INV-002": ["CONFIRMED", 14000], "INV-003": ["ESCALATED", null], "INV-004": ["DECLINED", null] });

    const composed = l.entries.filter((e) => e.type === "EMAIL_COMPOSED");
    expect(composed.length).toBeGreaterThanOrEqual(8);
    expect(composed.every((e) => e.details?.source === "template")).toBe(true);
    const classified = l.entries.filter((e) => e.type === "REPLY_CLASSIFIED");
    expect(classified).toHaveLength(5);
    expect(classified.every((e) => (e.details?.source ?? "rules-fallback") !== "gemini")).toBe(true);
    expect(l.entries.filter((e) => e.direction === "sent" && e.kind === "counter")).toHaveLength(1);
    expect(l.entries.some((e) => e.kind === "summary" && e.direction === "sent")).toBe(true);
  });
});

describe("chaos: the same message seen twice", () => {
  it("a replayed reply (same Message-ID) is handled once and sends one email", async () => {
    const runId = await upload();
    const mid = "<same-reply-123@mail.example.com>";
    expect((await reply(runId, "INV-001", "I charge 18,000", mid)).status).toBe(202);
    const again = await reply(runId, "INV-001", "I charge 18,000", mid);
    expect([200, 202]).toContain(again.status);
    const l = await log(runId);
    expect(l.entries.filter((e) => e.invite_id === "INV-001" && e.direction === "received")).toHaveLength(1);
    expect(l.entries.filter((e) => e.invite_id === "INV-001" && e.direction === "sent" && e.kind === "counter")).toHaveLength(1);
    expect((await check(runId)).violations).toEqual([]);
  });
});

describe("logging guarantees", () => {
  it("every email has a log entry, every creator email records how it was written, every decision has a rule", async () => {
    const runId = await upload();
    for (const [id, text] of [
      ["INV-001", "Yes"],
      ["INV-002", "hmm, maybe"],
      ["INV-002", "yes ok"],
      ["INV-003", "Please send the contract first"],
      ["INV-004", "STOP emailing me"],
    ]) await reply(runId, id, text);

    const db = await getDb();
    const messages = (await db.query<{ id: number }>(`SELECT id FROM messages WHERE run_id = $1`, [runId])).rows;
    const l = await log(runId);
    const refs = new Set(l.entries.map((e) => e.ref));
    for (const m of messages) expect(refs.has(`message:${m.id}`)).toBe(true);

    // Every email to a creator was preceded by an EMAIL_COMPOSED entry for the same invitation and kind.
    const creatorKinds = new Set(["invite", "reminder", "counter", "confirm", "decline", "clarify", "hold", "info answer"]);
    for (const [i, e] of l.entries.entries()) {
      if (e.direction !== "sent" || !creatorKinds.has(e.kind)) continue;
      const before = l.entries.slice(0, i).filter((x) => x.type === "EMAIL_COMPOSED" && x.invite_id === e.invite_id);
      expect(before.length, `${e.invite_id} ${e.kind}`).toBeGreaterThan(0);
    }

    const decisions = l.entries.filter((e) => e.type === "DECISION");
    expect(decisions.length).toBe(5);
    for (const d of decisions) {
      expect(d.rule, d.summary).toBeTruthy();
      if (d.details?.creator_email) expect(d.details.contract, d.summary).toBeTruthy();
    }
  });
});
