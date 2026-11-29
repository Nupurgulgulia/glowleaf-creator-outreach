import { json, jsonError } from "@/lib/api/http";
import { getDb } from "@/lib/db/client";
import { handleReply } from "@/lib/replies/handle";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? null : String(v));

/**
 * POST /api/replies — simulate or relay a creator reply.
 * Body: { invite_id, from, body, subject?, message_id?, run_id? }. Field aliases (text / message, sender,
 * inviteId) are accepted so a test script's format works without changes.
 * 202 accepted · 200 duplicate message_id · 404 unknown invitation · 409 invitation already closed (logged, nothing sent)
 */
export async function POST(req: Request) {
  let b: Record<string, unknown>;
  try {
    const type = req.headers.get("content-type") ?? "";
    if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
      b = Object.fromEntries((await req.formData()).entries());
    } else {
      b = (await req.json()) as Record<string, unknown>;
    }
  } catch {
    return jsonError(400, "BAD_JSON", "Send a JSON body like {\"invite_id\": \"INV-001\", \"from\": \"creator@example.com\", \"body\": \"Yes, happy to do it\"}.");
  }
  if (!b || typeof b !== "object") return jsonError(400, "BAD_JSON", "The body must be a JSON object.");

  const body = str(b.body ?? b.text ?? b.message ?? b.content ?? b.reply);
  if (body === null) return jsonError(400, "NO_BODY", "The reply text is missing (field `body`).");
  const input = {
    run_id: str(b.run_id ?? b.runId),
    invite_id: str(b.invite_id ?? b.inviteId ?? b.invitation_id),
    from: str(b.from ?? b.sender ?? b.email ?? b.from_email),
    subject: str(b.subject),
    body,
    message_id: str(b.message_id ?? b.messageId ?? b.id),
  };
  if (!input.invite_id && !input.subject && !input.from) {
    return jsonError(400, "NO_INVITATION", "Say which invitation this replies to: `invite_id`, a subject with [INV-001], or the creator's `from` address.");
  }

  try {
    const db = await getDb();
    const out = await handleReply(db, input);
    switch (out.status) {
      case "NOT_FOUND":
        return jsonError(404, "INVITATION_NOT_FOUND", out.message);
      case "DUPLICATE":
        return json(200, { accepted: false, duplicate: true, run_id: out.run_id, invite_id: out.invite_id });
      case "CLOSED":
        return json(409, {
          accepted: false,
          code: "INVITATION_CLOSED",
          message: `${out.invite_id} is already closed as ${out.result.outcome}. The reply was logged and nothing was sent.`,
          run_id: out.run_id,
          invitation: { invite_id: out.invite_id, outcome: out.result.outcome, agreed_fee: out.result.agreed_fee },
        });
      case "ACCEPTED":
        return json(202, {
          accepted: true,
          run_id: out.run_id,
          invitation: {
            invite_id: out.invite_id,
            stage: out.result.stage,
            outcome: out.result.outcome,
            agreed_fee: out.result.agreed_fee,
          },
          rule: out.result.rule,
          reason: out.result.reason,
          emails_sent: out.result.sent,
          classification: out.classification,
          classifier: out.classifier,
        });
    }
  } catch (e) {
    console.error("[POST /api/replies]", e);
    return jsonError(500, "INTERNAL_ERROR", "The reply could not be processed. Nothing was sent; it is safe to retry.");
  }
}
