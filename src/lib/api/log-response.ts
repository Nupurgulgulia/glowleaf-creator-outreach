/** Shared handler for the two conversation-log download routes. */
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/http";
import { getDb } from "@/lib/db/client";
import { LOG_FORMATS, filterEntries, getRunLog, logFilename, renderLog, type LogFormat } from "@/lib/runs/log";

export async function logResponse(req: Request, runId: string, inviteId: string | null) {
  const url = new URL(req.url);
  const format = (url.searchParams.get("format") ?? "json").toLowerCase();
  if (!LOG_FORMATS.includes(format as LogFormat)) {
    return jsonError(400, "BAD_FORMAT", `format must be one of ${LOG_FORMATS.join(", ")}.`);
  }
  try {
    const db = await getDb();
    const log = await getRunLog(db, runId, inviteId);
    if (!log) {
      return inviteId
        ? jsonError(404, "INVITATION_NOT_FOUND", `No invitation ${inviteId} in run ${runId}.`)
        : jsonError(404, "RUN_NOT_FOUND", `No run with id ${runId}.`);
    }
    // Optional filters, the same as on the Conversation log page.
    const p = url.searchParams;
    const f = { invite: p.get("invite"), creator: p.get("creator"), direction: p.get("direction"), kind: p.get("kind"), outcome: p.get("outcome"), q: p.get("q") };
    if (Object.values(f).some(Boolean)) log.entries = filterEntries(log.entries, f);

    const { body, contentType, ext } = renderLog(log, format as LogFormat);
    const headers: Record<string, string> = { "Content-Type": contentType, "Cache-Control": "no-store" };
    // csv and txt are downloads; json is shown inline unless ?download=1.
    if (format !== "json" || p.get("download") === "1") headers["Content-Disposition"] = `attachment; filename="${logFilename(log, ext)}"`;
    return new NextResponse(body, { status: 200, headers });
  } catch (e) {
    console.error("[GET log]", e);
    return jsonError(503, "DATABASE_UNAVAILABLE", "The database could not be reached. Try again in a moment.");
  }
}
