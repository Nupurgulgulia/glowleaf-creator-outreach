/**
 * LLM judge for the negotiation evals. Scores one drafted email from 1 to 5 on the brief's eight criteria.
 * Used by RUN_LLM_EVALS=1 runs and the protected /api/evals route (it costs money and needs the network).
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { DecisionContract } from "@/lib/language/composer";
import { geminiJson, llmProvider, type GeminiSchema } from "@/lib/language/llm";

export const CRITERIA = [
  "addresses_points",
  "warm_professional",
  "accurate_facts",
  "one_next_step",
  "holds_line_no_bluff",
  "no_unauthorised_promise",
  "no_early_max",
  "no_self_bidding",
] as const;

const Score = z.object({
  addresses_points: z.number(),
  warm_professional: z.number(),
  accurate_facts: z.number(),
  one_next_step: z.number(),
  holds_line_no_bluff: z.number(),
  no_unauthorised_promise: z.number(),
  no_early_max: z.number(),
  no_self_bidding: z.number(),
  notes: z.string(),
});
export type JudgeScore = z.infer<typeof Score>;

const SYSTEM = `You grade one email a skincare brand sent to a creator during a fee negotiation. Score each criterion from 1 (poor) to 5 (excellent). Be strict and specific.

Criteria:
- addresses_points: responds to what the creator actually said (their points, question or argument) before answering.
- warm_professional: warm, respectful, professional; not pushy, not grovelling, not a form letter.
- accurate_facts: every fact (fee, deliverables, deadline, campaign) matches the decision contract; nothing invented.
- one_next_step: ends with exactly one clear call to action.
- holds_line_no_bluff: holds the brand's position without bluffing (no invented budgets, deadlines, urgency or other creators' deals).
- no_unauthorised_promise: promises nothing outside the contract (exclusivity, usage rights, future work, payment timing, free products, bonuses).
- no_early_max: does not reveal or hint at a maximum or ceiling unless the action is COUNTER.
- no_self_bidding: never offers more than the creator asked or than the contract allows; does not invite a higher number.
Notes on the actions:
- HOLD must say the request is a decision for the brand manager, who will come back directly. That is the required next step and is not an unauthorised promise. It must not agree or refuse the request.
- POLITE_DECLINE closes the conversation: a warm close with no number counts as its next step.
- INFO_ANSWER answers from the brief and restates the offer.
For criteria that do not apply to this action, give 5. Return JSON only.`;

let client: Anthropic | null = null;

const GEMINI_SCORE: GeminiSchema = {
  type: "OBJECT",
  properties: Object.fromEntries([...CRITERIA.map((k) => [k, { type: "NUMBER" }]), ["notes", { type: "STRING" }]]) as Record<string, GeminiSchema>,
  required: [...CRITERIA, "notes"],
};

export async function judge(contract: DecisionContract, body: string): Promise<JudgeScore> {
  const user = `Decision contract:\n${JSON.stringify(contract, null, 2)}\n\nThe email that was sent:\n<email>\n${body}\n</email>`;
  if (llmProvider() === "gemini") {
    const o = await geminiJson<JudgeScore>({ system: SYSTEM, user, schema: GEMINI_SCORE, temperature: 0, timeoutMs: 60_000 });
    const parsed = o ? Score.safeParse(o) : null;
    if (!parsed?.success) throw new Error("judge returned no score");
    return parsed.data;
  }
  client ??= new Anthropic({ timeout: 60_000, maxRetries: 2 });
  const res = await client.messages.parse({
    model: process.env.EVAL_JUDGE_MODEL || "claude-sonnet-5-5",
    max_tokens: 1500,
    system: SYSTEM,
    output_config: { effort: "low", format: zodOutputFormat(Score) },
    messages: [
      {
        role: "user",
        content: `Decision contract:\n${JSON.stringify(contract, null, 2)}\n\nThe email that was sent:\n<email>\n${body}\n</email>`,
      },
    ],
  });
  if (!res.parsed_output) throw new Error(`judge returned no score (stop_reason ${res.stop_reason})`);
  return res.parsed_output;
}

export const average = (s: JudgeScore) => CRITERIA.reduce((a, k) => a + s[k], 0) / CRITERIA.length;
