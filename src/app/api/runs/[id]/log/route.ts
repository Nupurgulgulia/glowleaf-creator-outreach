import { logResponse } from "@/lib/api/log-response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/runs/{id}/log?format=json|csv|txt — the whole run's conversation log (emails, decisions, state, timers, errors). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return logResponse(req, id, null);
}
