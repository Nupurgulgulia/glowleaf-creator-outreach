/**
 * Negotiation quality evals (scenarios in src/lib/evals/scenarios.ts).
 *  - Always (no network): the decision must match, and the hard rules are checked in code on the email that would be
 *    sent (allowed amounts only, required facts, no ceiling before a counter, no promise words, guardrail fee check).
 *  - With RUN_LLM_EVALS=1 and a Claude or Gemini key: the real composer drafts, every draft must pass validation, and an
 *    LLM judge scores each email 1-5 on eight criteria. The run fails if any hard rule breaks or the average is below 4.
 *  - On the deployment: GET /api/evals (protected by EVAL_SECRET) runs the same scored evals with the server's key.
 */
import { describe, it, expect } from "vitest";
import { buildContract, templateFor } from "@/lib/core/drafting";
import { llmProvider } from "@/lib/language/llm";
import { CRITERIA } from "@/lib/evals/judge";
import { hardRuleProblems, plan, row, runScenario, SCENARIOS } from "@/lib/evals/scenarios";

const LIVE = process.env.RUN_LLM_EVALS === "1" && llmProvider() !== null;

describe("negotiation evals: decisions and hard rules (always run)", () => {
  it.each(SCENARIOS.map((s) => [s.id, s] as const))("%s", async (_id, s) => {
    const p = await plan(s);
    if (s.expect.decision) expect(p.decision?.type).toBe(s.expect.decision);
    expect(p.kind).toBe(s.expect.email);
    if (!p.kind) return;
    if (s.expect.fee !== undefined) expect(p.fee).toBe(s.expect.fee);
    expect(p.fee).toBeLessThanOrEqual(row.max_fee_snapshot);
    const contract = buildContract(row, p.kind, p.fee, p.topics, { lastMessage: s.message, classification: p.classification });
    const tpl = templateFor(row, p.kind, p.fee, p.topics);
    expect(tpl.subject.startsWith(`[${row.invite_id}]`)).toBe(true);
    expect(hardRuleProblems(tpl.text, contract, true)).toEqual([]);
  });

  it("covers 25+ scenarios", () => expect(SCENARIOS.length).toBeGreaterThanOrEqual(25));
});

describe.skipIf(!LIVE)("negotiation evals: drafted by the model and scored by an LLM judge", () => {
  it(
    "every draft passes the hard rules and the average judge score is at least 4",
    { timeout: 900_000 },
    async () => {
      const results = [];
      for (const s of SCENARIOS) {
        const r = await runScenario(s);
        if (r.action) results.push(r);
      }
      const scored = results.filter((r) => r.score);
      const avg = scored.reduce((a, r) => a + r.average!, 0) / scored.length;
      console.log(
        JSON.stringify(
          {
            average: Math.round(avg * 100) / 100,
            per_criterion: Object.fromEntries(CRITERIA.map((k) => [k, Math.round((scored.reduce((a, r) => a + r.score![k], 0) / scored.length) * 100) / 100])),
            fallbacks: results.filter((r) => r.source === "template").map((r) => r.id),
            low: scored.filter((r) => r.average! < 4).map((r) => ({ id: r.id, avg: r.average, notes: r.score!.notes })),
          },
          null,
          2,
        ),
      );
      expect(results.flatMap((r) => r.problems.map((p) => `${r.id}: ${p}`))).toEqual([]);
      expect(avg).toBeGreaterThanOrEqual(4);
    },
  );
});
