import { beforeEach, describe, expect, it } from "vitest";
import { useFreshTestDb, type Db } from "@/lib/db/client";
import { createRun } from "@/lib/runs/factory";
import { advanceRun } from "@/lib/runs/advance";
import { DEFAULT_TIMING } from "@/lib/runs/timing";
import { classifyByRules } from "@/lib/language/rules";
import { readAmounts } from "@/lib/language/amounts";
import { isCampaignMail } from "@/lib/mail/providers/gmail";

let db: Db;
beforeEach(async () => {
  process.env.DRY_RUN = "true";
  db = await useFreshTestDb();
});

const run = () =>
  createRun(
    db,
    [{ creator_id: "C001", name: "Riya", email: "r@example.com", niche: "", standard_fee: 10000, max_fee: 14000 }],
    [{ invite_id: "INV-001", creator_id: "C001", campaign: "Glow", product: "Glow", deliverables: "1 Reel", post_deadline: "2026-12-25", manager_email: "m@example.com" }],
    DEFAULT_TIMING,
    null,
  );
const later = (s: number) => new Date(Date.now() + s * 1000);
const sent = async () => (await db.query<{ kind: string }>(`SELECT kind FROM messages WHERE direction = 'OUT'`)).rows.map((r) => r.kind);

describe("after the hard stop", () => {
  it("sends no invitation, only the summary", async () => {
    const id = await run();
    await advanceRun(db, id, later(DEFAULT_TIMING.hard_stop_s + 5));
    expect(await sent()).toEqual(["SUMMARY"]);
  });

  it("closes a long-expired run without any email", async () => {
    const id = await run();
    await advanceRun(db, id, later(24 * 3600));
    expect(await sent()).toEqual([]);
    const r = (await db.query<{ status: string }>(`SELECT status FROM runs WHERE id = $1`, [id])).rows[0];
    expect(r.status).toBe("COMPLETE");
  });
});

describe("a refusal containing a yes word is never a yes", () => {
  it.each([
    "I can't say yes to 10000",
    "I cannot say yes to this",
    "Not a yes from me at 10000",
    "I won't accept 10000",
    "10000 doesn't work for me",
    "Yes I got your email, will think about it",
    "I'm not ok with 10000",
    "I would say yes if the fee were higher",
  ])("%s", (text) => {
    expect(classifyByRules(text, readAmounts(text), 10000).intent).not.toBe("ACCEPT");
  });

  it.each(["Yes", "Yes, no problem!", "Sounds good, can't wait", "10000 works for me", "Sure, why not", "Ok done"])("still a yes: %s", (text) => {
    expect(classifyByRules(text, readAmounts(text), 10000).intent).toBe("ACCEPT");
  });
});

it("reads replies for non-numeric invite ids", () => {
  expect(isCampaignMail({ subject: "Re: [INV-P2M] Collaboration", from: ["a@b.com"], to: [], inReplyTo: "", references: "" })).toBe(true);
});
