import { describe, it, expect } from "vitest";
import { readAmounts, wordsToNumber } from "@/lib/language/amounts";
import { cleanReply, stripQuotedAndSignature } from "@/lib/language/cleaner";
import { classifyReply } from "@/lib/language/classify";
import type { ModelCall } from "@/lib/language/claude";
import { decide } from "@/lib/core/policy";
import type { Classification, InvitationState } from "@/lib/core/types";
import { GOLDEN_REPLIES } from "./fixtures/golden-replies";

const ctx = { invite_id: "INV-001", product: "Glow Serum Launch", deliverables: "1 Reel and 2 Stories", outstanding_offer: 10000, counter_made: false };
const fresh: InvitationState = {
  invite_id: "INV-001",
  stage: "AWAITING_REPLY",
  outcome: null,
  offered_fee: 10000,
  agreed_fee: null,
  standard_fee: 10000,
  max_fee: 14000,
  reminder_count: 0,
  clarification_count: 0,
  counter_count: 0,
  do_not_contact: false,
  deliverables: "1 Reel and 2 Stories",
};

async function read(body: string, opts: { subject?: string; headers?: Record<string, string>; model?: ModelCall | null } = {}) {
  const c = cleanReply({ body, subject: opts.subject, headers: opts.headers });
  return classifyReply(c.text, ctx, { isAuto: c.isAuto, model: opts.model ?? null });
}

describe("amount parser", () => {
  it.each([
    ["12000", 12000],
    ["12,000", 12000],
    ["₹12,000", 12000],
    ["Rs. 12000/-", 12000],
    ["rs 12000", 12000],
    ["INR 12000", 12000],
    ["12k", 12000],
    ["12K", 12000],
    ["12.5k", 12500],
    ["1.2 lakh", 120000],
    ["2 lakhs", 200000],
    ["1,20,000", 120000],
    ["twelve thousand", 12000],
    ["one lakh twenty thousand", 120000],
    ["12000 rupees", 12000],
  ])("reads %s as %i", (text, value) => {
    expect(readAmounts(`My fee is ${text} for this.`).fee).toBe(value);
  });

  it("ignores audience sizes, small counts, dates, years and invite ids", () => {
    expect(readAmounts("I charge 18,000 and have 200k followers").candidates).toEqual([18000]);
    expect(readAmounts("1 Reel and 2 Stories for 3 months").candidates).toEqual([]);
    expect(readAmounts("Post by 2026-12-15, ok? INV-001").candidates).toEqual([]);
    expect(readAmounts("Back in 2027 maybe").candidates).toEqual([]);
  });

  it("treats contrasted amounts as not proposed", () => {
    expect(readAmounts("I want 14,000 not 10,000").fee).toBe(14000);
    expect(readAmounts("20k instead of 10k").fee).toBe(20000);
    expect(readAmounts("Your 10,000 is low, I need 13,000").fee).toBe(13000);
  });

  it("flags two proposals or a per-item fee as ambiguous", () => {
    expect(readAmounts("12000 or 13000").ambiguous).toBe(true);
    expect(readAmounts("10k per post").ambiguous).toBe(true);
    expect(readAmounts("12k for a reel and 2 stories").fee).toBe(12000);
  });

  it("wordsToNumber", () => {
    expect(wordsToNumber("fifteen thousand five hundred")).toBe(15500);
    expect(wordsToNumber("twenty-two thousand")).toBe(22000);
    expect(wordsToNumber("three")).toBeNull();
  });
});

describe("reply cleaner", () => {
  it("strips quoted history so the original 10,000 is never read", () => {
    const body = "I'd need 12,000.\n\nOn Sat, 28 Nov 2026 at 10:02, Glowleaf <o@g.in> wrote:\n> Fee: INR 10,000";
    expect(stripQuotedAndSignature(body)).toBe("I'd need 12,000.");
  });

  it("strips Outlook headers, signatures and mobile footers", () => {
    expect(stripQuotedAndSignature("Yes!\n\nSent from my iPhone")).toBe("Yes!");
    expect(stripQuotedAndSignature("Yes!\n--\nRiya | 200k followers")).toBe("Yes!");
    expect(stripQuotedAndSignature("Yes!\n\nFrom: Glowleaf\nSent: Saturday\nFee: INR 10,000")).toBe("Yes!");
    expect(stripQuotedAndSignature("Ok 14k\n\nRegards,\nRiya\n+91 98200 12345")).toBe("Ok 14k");
  });

  it("converts HTML and drops blockquotes", () => {
    expect(cleanReply({ body: "<div>Yes&nbsp;please</div><blockquote>INR 10,000</blockquote>" }).text).toBe("Yes please");
  });

  it("detects auto-replies by header, subject and wording", () => {
    expect(cleanReply({ body: "hi", headers: { "Auto-Submitted": "auto-replied" } }).isAuto).toBe(true);
    expect(cleanReply({ body: "hi", headers: { "Auto-Submitted": "no" } }).isAuto).toBe(false);
    expect(cleanReply({ body: "hi", subject: "Out of Office: [INV-001]" }).isAuto).toBe(true);
    expect(cleanReply({ body: "I'm currently away and will be back on Monday." }).isAuto).toBe(true);
    expect(cleanReply({ body: "Yes, happy to do it" }).isAuto).toBe(false);
  });
});

describe(`classifier golden set (${GOLDEN_REPLIES.length} replies, rules only)`, () => {
  it.each(GOLDEN_REPLIES.map((g) => [g.id, g] as const))("%s", async (_id, g) => {
    const r = await read(g.body, { subject: g.subject, headers: g.headers });
    expect(r.classification.intent).toBe(g.intent);
    if (g.fee !== undefined) expect(r.classification.fee).toBe(g.fee);
    const d = decide(fresh, r.classification, { confirmBelowStandardAtAsk: true });
    const kind = d.type === "OPT_OUT" ? "OPT_OUT" : d.type;
    expect(kind).toBe(g.decision);
    if (g.decisionFee !== undefined && "fee" in d) expect(d.fee).toBe(g.decisionFee);
  });

  it("has at least 40 cases", () => expect(GOLDEN_REPLIES.length).toBeGreaterThanOrEqual(40));
});

describe("classifier with a model: cross-checks and fallback", () => {
  const model = (c: Partial<Classification>): ModelCall => async () => ({ intent: "ACCEPT", fee: null, off_brief_terms: [], confidence: 0.95, evidence: "", ...c });

  it("uses the model when its reading checks out", async () => {
    const r = await read("Can you do 12k?", { model: model({ intent: "COUNTER_FEE", fee: 12000, evidence: "12k" }) });
    expect(r.source).toBe("claude");
    expect(r.classification).toMatchObject({ intent: "COUNTER_FEE", fee: 12000 });
  });

  it("rejects a model fee that is not in the text (hallucinated or injected)", async () => {
    const r = await read("Can you do a bit more?", { model: model({ intent: "COUNTER_FEE", fee: 13000, evidence: "a bit more" }) });
    expect(r.classification).toMatchObject({ intent: "UNCLEAR", fee: null });
  });

  it("keeps a plain yes when the model adds the offer amount on its own", async () => {
    const r = await read("Yes!", { model: model({ intent: "ACCEPT", fee: 10000, evidence: "Yes" }) });
    expect(r.classification).toMatchObject({ intent: "ACCEPT", fee: null });
  });

  it("falls back to rules when the evidence is not a quote", async () => {
    const r = await read("Not interested, thanks", { model: model({ intent: "ACCEPT", evidence: "happy to do it" }) });
    expect(r.source).toBe("rules-fallback");
    expect(r.classification.intent).toBe("DECLINE");
  });

  it("falls back to rules when the model fails or times out", async () => {
    const r = await read("Can you do 12k?", { model: async () => null });
    expect(r.source).toBe("rules-fallback");
    expect(r.classification).toMatchObject({ intent: "COUNTER_FEE", fee: 12000 });
  });

  it("low confidence becomes UNCLEAR", async () => {
    const r = await read("ok i guess 12k", { model: model({ intent: "ACCEPT", fee: 12000, confidence: 0.3, evidence: "12k" }) });
    expect(r.classification.intent).toBe("UNCLEAR");
  });

  it("never lets the model miss an exclusivity request or an opt-out", async () => {
    const ex = await read("Yes for 12k, exclusive to me please", { model: model({ intent: "ACCEPT", fee: 12000, evidence: "12k" }) });
    expect(ex.classification.intent).toBe("OFF_BRIEF_TERMS");
    let called = false;
    const stop = await read("STOP EMAILING ME", {
      model: async () => {
        called = true;
        return null;
      },
    });
    expect(stop.classification.intent).toBe("OPT_OUT");
    expect(called).toBe(false);
  });

  it("accepts the model's fee only if the parser counts it as the creator's proposal", async () => {
    const wrong = await read("I want 14,000 not 10,000", { model: model({ intent: "COUNTER_FEE", fee: 10000, evidence: "10,000" }) });
    expect(wrong.classification).toMatchObject({ intent: "UNCLEAR", fee: null });
    const followers = await read("18k please, I have 200k followers", { model: model({ intent: "COUNTER_FEE", fee: 200000, evidence: "200k followers" }) });
    expect(followers.classification).toMatchObject({ intent: "UNCLEAR", fee: null });
    const right = await read("I want 14,000 not 10,000", { model: model({ intent: "COUNTER_FEE", fee: 14000, evidence: "14,000" }) });
    expect(right.classification).toMatchObject({ intent: "COUNTER_FEE", fee: 14000 });
  });
});
