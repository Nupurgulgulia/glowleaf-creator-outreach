/**
 * C6 completion detector. After any change: is every invitation in the run closed? If so, send the summary
 * exactly once. The lock is a conditional update on runs.summary_sent_at: only the worker whose UPDATE
 * returns a row sends, so two ticks or a tick and a reply can never both send it.
 */
import type { Db } from "@/lib/db/client";
import { logEvent } from "@/lib/audit";
import { composeSummary } from "@/lib/mail/templates";
import { deliver } from "@/lib/mail/outbox";

export async function maybeComplete(db: Db, runId: string, now: Date = new Date()): Promise<boolean> {
  const open = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM invitations WHERE run_id = $1 AND outcome IS NULL`, [runId]);
  if (open.rows[0].n > 0) return false;

  return db.tx(async (q) => {
    const won = await q.query(
      `UPDATE runs SET summary_sent_at = $2, status = 'COMPLETE'
        WHERE id = $1 AND status = 'RUNNING' AND summary_sent_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM invitations WHERE run_id = $1 AND outcome IS NULL)
        RETURNING id`,
      [runId, now],
    );
    if (won.rows.length === 0) return false;

    const rows = (
      await q.query<{ invite_id: string; outcome: string; agreed_fee: number | null; manager_email: string }>(
        `SELECT invite_id, outcome, agreed_fee, manager_email FROM invitations WHERE run_id = $1`,
        [runId],
      )
    ).rows;

    // One summary per distinct manager, each with only their own invitations.
    const byManager = new Map<string, typeof rows>();
    for (const r of rows) byManager.set(r.manager_email, [...(byManager.get(r.manager_email) ?? []), r]);

    const sent: { to: string; lines: number; status: string }[] = [];
    for (const [to, list] of byManager) {
      const msg = composeSummary(list);
      const res = await deliver(q, { runId, inviteId: null, to, subject: msg.subject, text: msg.text, kind: "SUMMARY" });
      sent.push({ to, lines: list.length, status: res.status });
    }
    await logEvent(q, runId, null, "SUMMARY_SENT", { managers: sent });
    return true;
  });
}
