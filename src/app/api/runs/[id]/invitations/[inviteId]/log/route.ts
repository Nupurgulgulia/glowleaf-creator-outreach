import { logResponse } from "@/lib/api/log-response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/runs/{id}/invitations/{invite_id}/log?format=json|csv|txt — one conversation's log. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; inviteId: string }> }) {
  const { id, inviteId } = await ctx.params;
  return logResponse(req, id, decodeURIComponent(inviteId));
}
