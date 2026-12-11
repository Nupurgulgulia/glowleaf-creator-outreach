import { intakeWorkbook } from "@/lib/intake";
import { notifyFileError } from "@/lib/mail/notifier";
import { readUpload } from "@/lib/api/upload";
import { json, jsonError } from "@/lib/api/http";
import { background } from "@/lib/api/background";
import { getDb } from "@/lib/db/client";
import { createRun, recordRejectedRun } from "@/lib/runs/factory";
import { sendQueuedInvites } from "@/lib/runs/outreach";
import { getRunView, listRuns } from "@/lib/runs/queries";
import { resolveTiming } from "@/lib/runs/timing";
import { tickDue } from "@/lib/runs/tick";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** POST /api/runs — validate the workbook, then create the run and send every invitation. */
export async function POST(req: Request) {
  try {
    if (config.mailConfigError) return jsonError(503, "MAIL_NOT_CONFIGURED", config.mailConfigError);
    const upload = await readUpload(req);
    if (!upload.ok) return jsonError(upload.status, upload.code, upload.message);

    const timing = resolveTiming(upload.timing);
    if (!timing.ok) return jsonError(400, "BAD_TIMING", timing.message);

    const result = intakeWorkbook(upload.bytes);
    const db = await getDb();

    if (!result.ok) {
      const runId = await recordRejectedRun(db, result.errors, upload.filename);
      const notified = await notifyFileError(db, runId, result.errors, result.managerEmails, upload.filename);
      return json(422, {
        status: "REJECTED",
        run_id: runId,
        errors: result.errors,
        creator_emails_sent: 0,
        manager_notified: notified,
      });
    }

    const runId = await createRun(db, result.creators, result.invitations, timing.timing, upload.filename);
    await sendQueuedInvites(db, runId);
    const view = await getRunView(db, runId);
    return json(201, {
      run_id: runId,
      status: view!.status,
      deadline_at: view!.deadline_at,
      hard_stop_at: view!.hard_stop_at,
      timing: view!.timing,
      invitations: view!.invitations.map((i) => ({
        invite_id: i.invite_id,
        creator_id: i.creator_id,
        stage: i.stage,
        outcome: i.outcome,
        offered_fee: i.offered_fee,
      })),
    });
  } catch (e) {
    console.error("[POST /api/runs]", e);
    return jsonError(500, "INTERNAL_ERROR", "Something went wrong while processing the upload.", { detail: (e as Error).message });
  }
}

/** GET /api/runs?limit=N: runs newest first (default 50, max 500) with outcome counts. Also nudges a few due runs forward. */
export async function GET(req: Request) {
  const asked = Number(new URL(req.url).searchParams.get("limit"));
  const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, 500) : 50;
  try {
    const db = await getDb();
    await background(() => tickDue(db, new Date(), 3), "[GET /api/runs] opportunistic tick");
    return json(200, { runs: await listRuns(db, limit) });
  } catch (e) {
    console.error("[GET /api/runs]", e);
    return jsonError(503, "DATABASE_UNAVAILABLE", "The database could not be reached. Try again in a moment.");
  }
}
