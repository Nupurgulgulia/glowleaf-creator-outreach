/**
 * Opportunistic inbox polling from page views: at most once every 20 seconds per server instance, and never two at
 * once. The every-minute /api/tick always polls; this just makes replies show up faster while someone is watching.
 */
import type { Db } from "@/lib/db/client";
import { config } from "@/lib/config";
import { pollInbox } from "./poll";

const MIN_GAP_MS = 20_000;
let last = 0;
let running: Promise<unknown> | null = null;

export async function maybePollInbox(db: Db): Promise<void> {
  if (config.mailProvider !== "gmail" || config.dryRun) return;
  if (running || Date.now() - last < MIN_GAP_MS) return;
  last = Date.now();
  running = pollInbox(db, 10)
    .catch((e) => console.error("[inbox] opportunistic poll", e))
    .finally(() => {
      running = null;
    });
  await running;
}
