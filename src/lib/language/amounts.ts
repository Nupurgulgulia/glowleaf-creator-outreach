/**
 * Amount parser. Reads the fees a creator writes: 12000, 12,000, 1,20,000, ₹12,000, Rs. 12000/-, INR 12000,
 * 12k, 12.5K, 1.2 lakh, 2 lakhs, 1.5L, twelve thousand, fifteen thousand five hundred.
 *
 * It also decides which amounts are candidates for "the creator's proposal":
 *   - amounts about audience size ("200k followers") are not fees
 *   - amounts the creator contrasts against ("14,000 not 10,000", "instead of 10k", "your 10,000") are not proposals
 *   - small bare numbers ("1 Reel", "3 months") and bare years are not fees
 * The classifier only accepts a model-reported fee if this parser also finds it in the text.
 */

export interface FoundAmount {
  value: number;
  raw: string;
  index: number;
  /** Written with a currency marker or a k / lakh multiplier. */
  marked: boolean;
  /** Excluded from the proposal set, and why. */
  excluded: string | null;
}

export interface AmountReading {
  all: FoundAmount[];
  /** Distinct values that could be the creator's proposal. */
  candidates: number[];
  /** Exactly one candidate. */
  fee: number | null;
  /** More than one distinct candidate, or a fee that could be per item or in total. */
  ambiguous: boolean;
  ambiguity: string | null;
}

const NUM = String.raw`\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const AMOUNT_RE = new RegExp(
  String.raw`(?<cur>₹|rs\.?|inr|rupees?)?\s*(?<num>${NUM})\s*(?<mult>k\b|thousand\b|lakhs?\b|lacs?\b|l\b|lakh\b)?\s*(?<suffix>\/-|rupees?\b|rs\b|inr\b)?`,
  "gi",
);

const AUDIENCE_AFTER = /^\s*(\+\s*)?(followers?|subs(cribers)?|views|likes|fans|people|audience|reach|impressions|engagement|accounts|members|plays|streams)/i;
/** "can't go below 15,000" / "won't do under 15k": the amount is the creator's minimum ask, not a contrast. */
const FLOOR_BEFORE = /(can'?t|cannot|won'?t|will not|not able to|unable to|don'?t) (go|do (it|this)?|work|accept anything|take anything) (any )?(below|under|lower than|less than)\s*(the\s+)?(₹|rs\.?|inr)?\s*$/i;
const CONTRAST_BEFORE = /(\bnot|instead of|rather than|than|\bvs\.?|versus|from|your|you offered|offered(?: me| us| them)?|(?:brand|company|client|someone|they) (?:paid|pays|is paying|was paying)(?: me)?|paid me|offer of|offer is|above|over|below|under|beyond)\s*(the\s+)?(₹|rs\.?|inr)?\s*$/i;

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const WORD_SEQ = new RegExp(
  String.raw`\b((?:${Object.keys(UNITS).join("|")}|hundred|thousand|lakhs?|lacs?|and|-|\s)+)\b`,
  "gi",
);

/** "fifteen thousand five hundred" -> 15500, "one lakh twenty thousand" -> 120000. */
export function wordsToNumber(phrase: string): number | null {
  const tokens = phrase.toLowerCase().replace(/-/g, " ").split(/\s+/).filter((t) => t && t !== "and");
  if (!tokens.some((t) => ["thousand", "lakh", "lakhs", "lac", "lacs"].includes(t))) return null; // fees are in thousands
  if (!tokens.some((t) => t in UNITS)) return null; // a bare "lakh" after "1.2" is handled by the digit pattern
  let total = 0;
  let current = 0;
  for (const t of tokens) {
    if (t in UNITS) current += UNITS[t];
    else if (t === "hundred") current = (current || 1) * 100;
    else if (t === "thousand") {
      total += (current || 1) * 1000;
      current = 0;
    } else if (/^la(kh|c)s?$/.test(t)) {
      total += (current || 1) * 100000;
      current = 0;
    } else return null;
  }
  return total + current;
}

function multiplierOf(m: string | undefined): number {
  if (!m) return 1;
  const s = m.toLowerCase();
  if (s === "k" || s === "thousand") return 1000;
  return 100000; // lakh, lakhs, lac, lacs, l
}

export function readAmounts(text: string): AmountReading {
  const all: FoundAmount[] = [];
  const t = text.replace(/[‘’]/g, "'");

  for (const m of t.matchAll(AMOUNT_RE)) {
    const g = m.groups!;
    if (!g.num) continue;
    const start = m.index ?? 0;
    const before = t.slice(Math.max(0, start - 1), start);
    const after = t.slice(start + m[0].length);
    // Skip parts of dates, times and IDs: 2026-12-15, 15/12, 10:30, INV-001.
    if (/[\d/:-]$/.test(before) || /^[/:-]\d/.test(after)) continue;
    const l = g.mult?.toLowerCase();
    if (l === "l" && !/^\d+(\.\d+)?$/.test(g.num)) continue;
    const base = Number(g.num.replace(/,/g, ""));
    if (!Number.isFinite(base)) continue;
    const value = Math.round(base * multiplierOf(g.mult));
    const marked = Boolean(g.cur || g.mult || g.suffix);

    let excluded: string | null = null;
    if (AUDIENCE_AFTER.test(after)) excluded = "audience size";
    else if (!marked && value < 500) excluded = "small number (not a fee)";
    else if (!marked && /^(19|20)\d\d$/.test(g.num)) excluded = "looks like a year";
    else if (!FLOOR_BEFORE.test(t.slice(Math.max(0, start - 40), start)) && CONTRAST_BEFORE.test(t.slice(Math.max(0, start - 24), start))) excluded = "contrasted, not proposed";
    all.push({ value, raw: m[0].trim(), index: start, marked, excluded });
  }

  for (const m of t.matchAll(WORD_SEQ)) {
    const value = wordsToNumber(m[1]);
    if (value === null || value === 0) continue;
    const before = t.slice(Math.max(0, (m.index ?? 0) - 24), m.index ?? 0);
    const after = t.slice((m.index ?? 0) + m[0].length);
    let excluded: string | null = null;
    if (AUDIENCE_AFTER.test(after)) excluded = "audience size";
    else if (!FLOOR_BEFORE.test(before) && CONTRAST_BEFORE.test(before)) excluded = "contrasted, not proposed";
    all.push({ value, raw: m[1].trim(), index: m.index ?? 0, marked: true, excluded });
  }

  all.sort((a, b) => a.index - b.index);
  const candidates = [...new Set(all.filter((a) => !a.excluded).map((a) => a.value))];
  let ambiguity: string | null = null;
  if (candidates.length > 1) ambiguity = `more than one amount: ${candidates.join(", ")}`;
  else if (candidates.length === 1 && /\b(per|each|every)\s+(post|reel|story|stories|video|deliverable|piece|item)\b|\/\s*(post|reel|story)\b/i.test(t)) {
    ambiguity = "the fee could be per item or in total";
  }
  return {
    all,
    candidates,
    fee: candidates.length === 1 && !ambiguity ? candidates[0] : null,
    ambiguous: ambiguity !== null,
    ambiguity,
  };
}
