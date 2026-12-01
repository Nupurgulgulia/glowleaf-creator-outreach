import { timingSafeEqual } from "node:crypto";
import { json, jsonError } from "@/lib/api/http";
import { getDb } from "@/lib/db/client";
import { tickDue } from "@/lib/runs/tick";
import { pollInbox } from "@/lib/inbound/poll";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST (or GET) /api/tick — advance every run with work due. Called every minute by an external scheduler.
 * When TICK_SECRET is set, the caller must send it as `x-tick-secret`, `Authorization: Bearer <secret>`
 * (the format Vercel and most cron services use) or `?secret=`. A tick only ever does work that is already
 * due, so calling it extra times is harmless.
 */
function authorised(req: Request): boolean {
  const secret = process.env.TICK_SECRET;
  if (!secret) return true;
  const url = new URL(req.url);
  const given =
    req.headers.get("x-tick-secret") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? url.searchParams.get("secret") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: Request) {
  if (!authorised(req)) return jsonError(401, "UNAUTHORISED", "Missing or wrong tick secret.");
  try {
    const db = await getDb();
    const started = Date.now();
    // 1. Read new replies from the mailbox (Gmail). 2. Fire due timers and close finished runs.
    const inbox = config.mailProvider === "gmail" && !config.dryRun ? await pollInbox(db) : null;
    const r = await tickDue(db);
    return json(200, { processed: r.runs, inbox, ms: Date.now() - started, results: r.results });
  } catch (e) {
    console.error("[tick]", e);
    return jsonError(503, "DATABASE_UNAVAILABLE", "The tick could not reach the database; the next tick will retry.");
  }
}

export const POST = handle;
export const GET = handle;
