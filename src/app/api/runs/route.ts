import { intakeWorkbook } from "@/lib/intake";
import { notifyFileError } from "@/lib/mail/notifier";
import { readUpload } from "@/lib/api/upload";
import { json, jsonError } from "@/lib/api/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/runs — start a run from the workbook.
 * Step 2: intake only. A bad file gets 422 plus a FILE_ERROR email to every valid manager address.
 * A good file is acknowledged; run creation and creator outreach arrive in step 3.
 */
export async function POST(req: Request) {
  try {
    const upload = await readUpload(req);
    if (!upload.ok) return jsonError(upload.status, upload.code, upload.message);

    const result = intakeWorkbook(upload.bytes);
    if (!result.ok) {
      const notified = await notifyFileError(result.errors, result.managerEmails, upload.filename);
      return json(422, {
        status: "REJECTED",
        errors: result.errors,
        creator_emails_sent: 0,
        manager_notified: notified.map((n) => n.to),
      });
    }

    return json(202, {
      status: "VALIDATED",
      creators: result.creators.length,
      invitations: result.invitations.map((i) => ({
        invite_id: i.invite_id,
        creator_id: i.creator_id,
        campaign: i.campaign,
        manager_email: i.manager_email,
      })),
      creator_emails_sent: 0,
      note: "File is valid. Run creation and outreach are enabled in the next build step.",
    });
  } catch (e) {
    console.error("[POST /api/runs]", e);
    return jsonError(500, "INTERNAL_ERROR", "Something went wrong while processing the upload. No creator was contacted.");
  }
}

export function GET() {
  return jsonError(405, "METHOD_NOT_ALLOWED", "Use POST with multipart/form-data and a `file` field.");
}
