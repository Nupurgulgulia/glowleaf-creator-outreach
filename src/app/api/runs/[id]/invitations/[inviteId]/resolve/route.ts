import { json, jsonError } from "@/lib/api/http";
import { getDb } from "@/lib/db/client";
import { ResolveError, resolveEscalation, type Decision } from "@/lib/core/resolve";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST /api/runs/{id}/invitations/{inviteId}/resolve: the manager's decision on an escalated invitation.
 * Body: {"decision": "APPROVE", "fee": 15000, "note"?: "..."} or {"decision": "DECLINE", "note"?: "..."}.
 * 200 with the decision and the email sent · 400 bad input · 404 unknown · 409 not escalated / already decided
 * · 422 fee above max or blocked by the safety check · 502 the email could not be sent (nothing recorded, safe to retry).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; inviteId: string }> }) {
  const { id, inviteId } = await ctx.params;
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, "BAD_JSON", 'Send {"decision": "APPROVE", "fee": 15000} or {"decision": "DECLINE"}.');
  }
  const decision = String(b.decision ?? b.action ?? "").toUpperCase().replace(/^APPROVED$/, "APPROVE").replace(/^DECLINED$/, "DECLINE") as Decision;
  try {
    const db = await getDb();
    const out = await resolveEscalation(db, id, decodeURIComponent(inviteId), {
      decision,
      fee: b.fee == null || b.fee === "" ? null : Number(b.fee),
      note: b.note == null ? null : String(b.note),
    });
    return json(200, out);
  } catch (e) {
    if (e instanceof ResolveError) return jsonError(e.status, e.code, e.message);
    console.error("[POST resolve]", e);
    return jsonError(500, "INTERNAL_ERROR", "The decision could not be saved. Nothing was sent; it is safe to retry.");
  }
}
