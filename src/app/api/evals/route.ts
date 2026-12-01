import { timingSafeEqual } from "node:crypto";
import { json, jsonError } from "@/lib/api/http";
import { llmProvider } from "@/lib/language/llm";
import { composerModelName } from "@/lib/language/composer";
import { CRITERIA } from "@/lib/evals/judge";
import { runScenario, SCENARIOS } from "@/lib/evals/scenarios";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * GET /api/evals?offset=0&limit=3 — runs the scored negotiation evals with the server's own model key (which never
 * leaves the server). Protected by EVAL_SECRET (header x-eval-secret or ?secret=); disabled when it is not set.
 * Small batches keep each request inside the function time limit and the model's rate limits.
 */
function authorised(req: Request): boolean {
  const secret = process.env.EVAL_SECRET;
  if (!secret) return false;
  const given = req.headers.get("x-eval-secret") ?? new URL(req.url).searchParams.get("secret") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(req: Request) {
  if (!authorised(req)) return jsonError(401, "UNAUTHORISED", "Evals are disabled or the secret is wrong.");
  if (!llmProvider()) return jsonError(503, "NO_MODEL", "No language model key is configured on the server.");
  const url = new URL(req.url);
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
  const limit = Math.min(5, Math.max(1, Number(url.searchParams.get("limit") ?? 3) || 3));
  const batch = SCENARIOS.slice(offset, offset + limit);
  const results = [];
  for (const s of batch) results.push(await runScenario(s));
  return json(200, {
    provider: llmProvider(),
    model: composerModelName(),
    criteria: CRITERIA,
    total: SCENARIOS.length,
    offset,
    next: offset + limit < SCENARIOS.length ? offset + limit : null,
    results,
  });
}
