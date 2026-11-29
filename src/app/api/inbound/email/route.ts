import { json, jsonError } from "@/lib/api/http";
import { getDb } from "@/lib/db/client";
import { fetchReceivedEmail } from "@/lib/inbound/resend";
import { verifySvix } from "@/lib/inbound/svix";
import { htmlToText } from "@/lib/language/cleaner";
import { testRecipient } from "@/lib/mail/sender";
import { handleReply } from "@/lib/replies/handle";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

interface ReceivedEvent {
  type?: string;
  data?: { email_id?: string; from?: string; to?: string[] | string; subject?: string; message_id?: string };
}

/**
 * POST /api/inbound/email: Resend `email.received` webhook. Creators reply to reply+INV-001.<run>@<receiving domain>;
 * the reply is fetched from Resend and goes through the same path as POST /api/replies.
 * Returns 2xx for anything that should not be retried (unknown invitation, closed, duplicate, other event types) and
 * 5xx only for transient failures, so Resend's retries are safe (duplicates are dropped by the email id).
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (secret) {
    const v = verifySvix(
      secret,
      { id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature") },
      raw,
    );
    if (!v.ok) return jsonError(401, "BAD_SIGNATURE", v.reason);
  } else {
    console.warn("[inbound] RESEND_WEBHOOK_SECRET is not set; accepting an unsigned webhook");
  }

  let event: ReceivedEvent;
  try {
    event = JSON.parse(raw) as ReceivedEvent;
  } catch {
    return jsonError(400, "BAD_JSON", "The webhook body is not JSON.");
  }
  if (event.type !== "email.received") return json(200, { ignored: true, reason: `event ${event.type ?? "unknown"} is not handled` });
  const emailId = event.data?.email_id;
  if (!emailId) return jsonError(400, "NO_EMAIL_ID", "data.email_id is missing.");

  try {
    const mail = await fetchReceivedEmail(emailId);
    const body = mail.text?.trim() ? mail.text : mail.html ? htmlToText(mail.html) : "";
    const subject = mail.subject ?? event.data?.subject ?? null;
    let from = mail.from || event.data?.from || null;
    // Test-delivery mode: the tester replies from their own inbox to a copy labelled "(for creator@...)".
    const tester = testRecipient();
    const forAddr = subject?.match(/\(for ([^)\s]+@[^)\s]+)\)/)?.[1];
    if (tester && forAddr && from?.toLowerCase().includes(tester.toLowerCase())) from = forAddr;

    const db = await getDb();
    const out = await handleReply(db, {
      from,
      to: mail.to.length ? mail.to : event.data?.to ?? null,
      subject,
      body,
      message_id: `resend-in-${emailId}`,
      headers: mail.headers,
    });
    if (out.status === "NOT_FOUND") return json(200, { accepted: false, code: "INVITATION_NOT_FOUND", message: out.message });
    if (out.status === "DUPLICATE") return json(200, { accepted: false, duplicate: true, invite_id: out.invite_id });
    return json(200, {
      accepted: out.status === "ACCEPTED",
      run_id: out.run_id,
      invite_id: out.invite_id,
      outcome: out.result.outcome,
      rule: out.result.rule,
      emails_sent: out.result.sent,
    });
  } catch (e) {
    console.error("[inbound]", e);
    return jsonError(500, "INBOUND_FAILED", "The reply could not be processed; Resend will retry.");
  }
}
