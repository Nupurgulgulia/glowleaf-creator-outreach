/** Negotiation composer: draft validation, one redraft with reasons, template fallback. No network. */
import { describe, it, expect } from "vitest";
import { amountsInDraft, composeBody, validateDraft, type DecisionContract } from "@/lib/language/composer";
import { buildContract, templateFor, type DraftRow } from "@/lib/core/drafting";

const row: DraftRow = {
  run_id: "r1",
  invite_id: "INV-001",
  name: "Riya Kapoor",
  niche: "Skincare",
  campaign: "Glow Serum Launch",
  product: "Glow Serum Launch",
  deliverables: "1 Reel and 2 Stories",
  post_deadline: "2026-12-15",
  standard_fee_snapshot: 10000,
  max_fee_snapshot: 14000,
  offered_fee: 10000,
};

const counter = buildContract(row, "COUNTER", 14000, [], { lastMessage: "I charge 18,000, I have 200k followers", classification: { intent: "COUNTER_FEE", fee: 18000, off_brief_terms: [], confidence: 0.9, evidence: "18,000", key_points: ["has 200k followers"] } });
const invite = buildContract(row, "INVITE", 10000);

const GOOD_COUNTER = `Hi Riya,

Thank you for coming back so quickly, and for sharing your numbers. The audience you have built in skincare is impressive, and it is exactly why we reached out to you for the Glow Serum Launch.

We have looked at this carefully. The most we can offer for this campaign is INR 14,000 for 1 Reel and 2 Stories. We would genuinely love to have you on board, and we think the serum will suit your audience well.

If that works for you, just reply yes and we will lock it in today.

Warmly,
Team Glowleaf`;

describe("draft validation", () => {
  it("accepts a good counter", () => {
    expect(validateDraft(GOOD_COUNTER, counter)).toEqual([]);
  });

  it("rejects any amount outside the allowed ones, including rounding and words", () => {
    expect(validateDraft(GOOD_COUNTER.replace("INR 14,000", "INR 15,000"), counter).join()).toMatch(/15000/);
    expect(validateDraft(GOOD_COUNTER.replace("INR 14,000", "₹14k"), counter)).toEqual([]);
    expect(validateDraft(GOOD_COUNTER.replace("INR 14,000", "fourteen thousand rupees"), counter).join()).toMatch(/in words/);
    expect(validateDraft(GOOD_COUNTER + "\nMaybe 12,500 later.", counter).join()).toMatch(/12500/);
  });

  it("ignores numbers that belong to the brief (deliverables, dates) and audience sizes are never written as fees", () => {
    expect(amountsInDraft("1 Reel and 2 Stories by 2026-12-15 for INR 14,000", counter)).toEqual([14000]);
  });

  it("requires the counter amount, the sender name, and 60-170 words", () => {
    expect(validateDraft(GOOD_COUNTER.replace("INR 14,000", "a fair fee"), counter).join()).toMatch(/must state the counter/);
    expect(validateDraft(GOOD_COUNTER.replace("Team Glowleaf", "Glowleaf"), counter).join()).toMatch(/signed/);
    expect(validateDraft("Hi Riya, INR 14,000? Team Glowleaf", counter).join()).toMatch(/60 to 170/);
  });

  it("blocks promise words and ceiling talk where a ceiling must not be revealed", () => {
    expect(validateDraft(GOOD_COUNTER.replace("today.", "today, with exclusivity included."), counter).join()).toMatch(/exclusivity/);
    const inviteBody = templateFor(row, "INVITE", 10000, []).text + "\nThis is our maximum budget, so please do not ask for more. ".repeat(4);
    expect(validateDraft(inviteBody, invite).join()).toMatch(/maximum or ceiling/);
  });

  it("an invitation must state fee, deliverables, deadline and the ad disclosure", () => {
    const problems = validateDraft("Hi Riya, we would love to have you. ".repeat(12) + "\nTeam Glowleaf", invite).join(" | ");
    expect(problems).toMatch(/INR 10,000/);
    expect(problems).toMatch(/deliverables/);
    expect(problems).toMatch(/posting deadline/);
    expect(problems).toMatch(/ad disclosure/);
  });

  it("never repeats a sentence already sent in the thread", () => {
    const prev = "We have looked at this carefully and we would love to work with you.";
    const body = GOOD_COUNTER.replace("We have looked at this carefully.", prev);
    expect(validateDraft(body, counter, [prev]).join()).toMatch(/repeats a sentence/);
  });
});

describe("compose flow", () => {
  const tpl = templateFor(row, "COUNTER", 14000, []).text;

  it("uses a valid model draft", async () => {
    const r = await composeBody(counter, tpl, [], async () => GOOD_COUNTER);
    expect(r).toMatchObject({ source: "model", body: GOOD_COUNTER, fallback_reason: null });
  });

  it("redrafts once with the failure reasons, then accepts the fix", async () => {
    const feedbacks: (string[] | null)[] = [];
    const r = await composeBody(counter, tpl, [], async (_c, fb) => {
      feedbacks.push(fb);
      return fb ? GOOD_COUNTER : GOOD_COUNTER.replace("INR 14,000", "INR 16,000");
    });
    expect(r.source).toBe("model");
    expect(r.attempts).toHaveLength(2);
    expect(feedbacks[1]?.join()).toMatch(/16000/);
  });

  it("falls back to the plain template after two bad drafts, or when the model fails", async () => {
    const bad = await composeBody(counter, tpl, [], async () => "Sure, INR 20,000 is fine. Team Glowleaf");
    expect(bad).toMatchObject({ source: "template", body: tpl, fallback_reason: "two drafts failed validation" });
    expect(bad.attempts).toHaveLength(2);
    const down = await composeBody(counter, tpl, [], async () => null);
    expect(down).toMatchObject({ source: "template", body: tpl, fallback_reason: "model unavailable" });
    const none = await composeBody(counter, tpl, [], null);
    expect(none).toMatchObject({ source: "template", fallback_reason: "no language model configured" });
  });

  it("the contract carries only the allowed amounts and the facts", () => {
    const c: DecisionContract = counter;
    expect(c).toMatchObject({ action: "COUNTER", allowed_amounts: [14000], amount: 14000, key_points: ["has 200k followers"] });
    expect(buildContract(row, "DECLINE", 14000)).toMatchObject({ action: "POLITE_DECLINE", allowed_amounts: [], amount: null });
    expect(buildContract(row, "HOLD", 10000).allowed_amounts).toEqual([]);
  });
});

describe("no stray numbers", () => {
  it("rejects audience sizes and other figures, even when the creator mentioned them", () => {
    const body = GOOD_COUNTER.replace("The audience you have built", "Your 200k followers");
    expect(validateDraft(body, counter).join()).toMatch(/200000/);
  });
});
