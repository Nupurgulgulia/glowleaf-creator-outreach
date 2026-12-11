/**
 * Deterministic reading of a reply. Runs first for opt-outs and off-brief terms (always), and is the
 * whole classifier when no model is configured or the model fails.
 */
import type { Classification } from "@/lib/core/types";
import type { AmountReading } from "./amounts";

export const OPT_OUT =
  /\b(unsubscribe|opt[- ]?out|stop (emailing|e-mailing|mailing|contacting|messaging|texting|sending|writing)|(do not|don'?t|dont|never) (contact|email|e-mail|mail|message|write to|reach out to) me|(do not|don'?t|dont) (email|e-mail|contact|message) (me )?again|remove me|take me off|no (more|further) (emails|mails|messages)|leave me alone|stop spamming|mail mat (karo|bhejo)|mat bhejo)\b/i;

const EXCLUSIVITY = /\b(exclusiv\w*)\b/i;
const AD_REUSE =
  /\b(paid (ads?|media|promotion|partnership ads?)|ads? (usage|rights)|usage rights|content rights|whitelist\w*|boost(ing|ed)?\b|reuse|re-use|repurpos\w*|perpetu\w*|run (it|this|my (content|video|reel|post)|the (content|video|reel|post)) (as|in|for) (an? )?(ads?|advertis\w*)|(use|using|run|running) (my|the|this) (content|video|reel|post) (in|for|as) (your )?(ads?|advertis\w*|campaigns?)|(in|for) (your )?(paid )?(ads|advertising|advertisements))\b/i;

const DECLINE =
  /\b(not interested|no,? thanks?|no thank you|not for me|i'?ll pass|will pass|have to pass|pass on this|(can'?t|cannot|won'?t be able to|unable to|not able to) (do|take( this)?( up)?|commit|participate|work on)|not available|not this time|decline|maybe next time|nahi|nahin|nope)\b|^\s*no\.?\s*$/i;

const ACCEPT =
  /\b(yes|yeah|yep|yup|sure|ok(ay)?|deal|done|sounds (good|great|perfect)|works for me|that works|happy to|glad to|count me in|i'?m in|agreed?|accept(ed)?|confirm(ed)?|let'?s do (it|this)|go ahead|absolutely|definitely|perfect|haan|haa+n|ha+ji|theek hai|thik hai|chalega|done deal)\b/i;

const HEDGE =
  /\b(maybe|may be|let me (see|think|check)|i'?ll (think|see|check|get back)|get back to you|not sure|unsure|depends|might|possibly|perhaps|hmm+|let me know|thinking about it|think about it|will think|will confirm later|soch|dekhte)\b/i;

// "No problem" and "can't wait" are enthusiasm, not refusals; they are removed before looking for a negation.
const FRIENDLY_NEGATIVES = /\b(no problem|not a problem|no worries|no issues?|why not|can'?t wait|cannot wait|couldn'?t be happier|not bad( at all)?)\b/gi;
const NEGATED_YES =
  /(\b(not|never|cannot)\b|n'?t\b)[^.!?,;]{0,30}?\b(yes|ok(ay)?|fine|deal|accept\w*|agree\w*|confirm\w*|works?|do (it|this)|happy|go ahead|sure|possible|enough)\b/i;
const CONDITIONAL_YES =
  /(\bwould\b|'d\b)[^.!?]{0,40}\bif\b|\bonly if\b|\bif (the|your) (fee|price|budget|rate|amount|offer|pay)\b|\bif you (can |could )?(pay|increase|raise|offer|match)\b/i;

/** A reply that contains a "yes" word but does not actually say yes. */
export function isHollowYes(text: string): boolean {
  const t = text.replace(/\u2019/g, "'").replace(FRIENDLY_NEGATIVES, " ");
  return NEGATED_YES.test(t) || CONDITIONAL_YES.test(t);
}

// Other requests the brief does not cover. Each is escalated to the manager, never agreed or refused by the app.
const PAYMENT_ADVANCE = /\b(advance( payment)?|upfront|up-front|pay(ment)? (me )?(before|first|in advance)|half (now|before|upfront)|\d{1,3} ?% (now|advance|upfront|before))\b/i;
const FREE_PRODUCTS = /\b(free (products?|samples?|kits?|stuff|goodies)|pr (package|kit|box|hamper)|send (me )?(some |the |your )?(full |whole |entire )?(products?|samples?|a kit|range|line|collection)|products? for free|for free|free of cost|complimentary (products?|kit|range)|gift(ed)? (products?|kit))\b/i;
const EXTRA_DELIVERABLES =
  /\b((extra|additional|one more|another|bonus) (reels?|stories|story|posts?|videos?|deliverables?|shorts?|youtube)|add (a|an|another|one more) (reel|story|post|video)|instead of (the |a |an )?(reels?|stories|story|post|video)|(youtube|blog) (video|post) (too|as well|also))\b/i;
const DEADLINE_CHANGE =
  /\b(extend(ed|ing)? (the )?(deadline|date)|extension|postpone|push (it|this|the (deadline|date)|back)|later date|more time|reschedule|move the (deadline|date|post)|(post|publish|go live) (it )?(after|later than|next (week|month))|after the deadline|can'?t make (it by|the deadline))\b/i;
const CONTRACT = /\b(contract|agreement|nda|non-disclosure|terms and conditions|t&c|legal (terms|paperwork)|paperwork|sign (a|the) (doc|document|contract))\b/i;

/** Off-brief requests found in the text, as readable terms; the policy engine escalates any of them. */
export function detectOffBrief(text: string): string[] {
  const terms: string[] = [];
  if (EXCLUSIVITY.test(text)) terms.push("exclusivity");
  const ad = text.match(AD_REUSE);
  if (ad) terms.push(`content reuse in ads ("${ad[0]}")`);
  const pick = (re: RegExp, label: string) => {
    const m = text.match(re);
    if (m) terms.push(`${label} ("${m[0]}")`);
  };
  pick(PAYMENT_ADVANCE, "payment advance");
  pick(FREE_PRODUCTS, "free products");
  pick(EXTRA_DELIVERABLES, "extra or different deliverables");
  pick(DEADLINE_CHANGE, "deadline change");
  pick(CONTRACT, "contract");
  return terms;
}

/** The escalation category for a list of off-brief terms (the first, most specific match). */
export function escalationCategoryOf(terms: string[]): import("@/lib/core/types").EscalationCategory {
  const t = terms.join(" ").toLowerCase();
  if (/exclusiv/.test(t)) return "exclusivity";
  if (/reuse|usage|rights|whitelist|ads?\b|boost/.test(t)) return "usage_rights";
  if (/advance|upfront/.test(t)) return "payment_advance";
  if (/free products|samples|kit/.test(t)) return "free_products";
  if (/deliverable/.test(t)) return "extra_deliverables";
  if (/deadline|extension|postpone/.test(t)) return "deadline_change";
  if (/contract|agreement|nda|paperwork/.test(t)) return "contract";
  return "other";
}

const QUESTION_TOPICS: [import("@/lib/core/types").QuestionTopic, RegExp][] = [
  ["deadline", /\b(deadline|due|by when|when (do|should|would|must) (i|we)|which date|what date|post(ing)? date|go live|timeline|kab tak|kab)\b/i],
  ["deliverables", /\b(deliverables?|reels?|stories|story|posts?|how many|what (do|should) (i|you) (need|want)|format|length|duration|kya (karna|banana))\b/i],
  ["fee", /\b(fee|budget|pay(ment|ing)?|rate|how much|compensation|paid|kitna|paisa)\b/i],
  ["product", /\b(product|serum|skincare|ingredients?|brand|what is (it|the product))\b/i],
  ["campaign", /\b(campaign|launch|brief|theme|concept)\b/i],
];

/** A factual question about the brief: a "?" or a question word, plus at least one topic the brief can answer. */
export function detectQuestion(text: string): string[] {
  const asks = /\?|\b(what|when|which|how|kya|kab|kitna|could you (tell|share|confirm)|can you (tell|share|confirm)|let me know)\b/i.test(text);
  if (!asks) return [];
  return QUESTION_TOPICS.filter(([, re]) => re.test(text)).map(([topic]) => topic);
}

const HINGLISH = /\b(haan|haa+n|nahi|nahin|hai|hain|mein|karo|karna|karenge|kya|theek|thik|chalega|bhai|yaar|accha|acha|ji|toh|bhi|kar sakti|kar sakta|kitna|paisa|kab)\b/i;

export function detectLanguage(text: string): "en" | "hinglish" {
  const hits = (text.match(new RegExp(HINGLISH, "gi")) ?? []).length;
  return hits >= 1 && /[a-z]/i.test(text) ? "hinglish" : "en";
}

export function isOptOut(text: string): boolean {
  return OPT_OUT.test(text);
}

/** `offer` is the outstanding offer: a fee equal to it is a yes (ACCEPT), any other fee is a proposal (COUNTER_FEE). */
export function classifyByRules(text: string, amounts: AmountReading, offer: number | null = null): Classification {
  const t = text.trim();
  if (!t) return { intent: "UNCLEAR", fee: null, off_brief_terms: [], confidence: 0.3, evidence: "" };
  const ev = (re: RegExp) => t.match(re)?.[0] ?? t.slice(0, 80);

  if (isOptOut(t)) return { intent: "OPT_OUT", fee: null, off_brief_terms: [], confidence: 1, evidence: ev(OPT_OUT) };

  const terms = detectOffBrief(t);
  if (terms.length) {
    const quote = terms[0].match(/\("(.+)"\)$/)?.[1] ?? (EXCLUSIVITY.test(t) ? ev(EXCLUSIVITY) : t.slice(0, 80));
    return { intent: "OFF_BRIEF_TERMS", fee: amounts.fee, off_brief_terms: terms, confidence: 0.9, evidence: quote };
  }

  const hedged = HEDGE.test(t);
  if (amounts.ambiguous) {
    const others = offer != null ? amounts.candidates.filter((c) => c !== offer) : [];
    if (!(others.length === 1 && amounts.candidates.includes(offer!) && !/per (post|reel|story|item|deliverable)/i.test(t))) {
      return { intent: "UNCLEAR", fee: null, off_brief_terms: [], confidence: 0.4, evidence: amounts.ambiguity ?? "" };
    }
    amounts = { ...amounts, fee: others[0], ambiguous: false, ambiguity: null };
  }

  if (amounts.fee !== null) {
    // "Is the fee 10,000 for both reels?" is a question about the offer, not an acceptance or a proposal.
    const qTopics = detectQuestion(t);
    if (qTopics.length && /\?/.test(t) && !ACCEPT.test(t) && !/\b(can you|could you|would you|will you) (do|make it|go|pay|match|meet|offer|increase|raise)\b/i.test(t)) {
      return { intent: "QUESTION", fee: null, off_brief_terms: [], confidence: 0.7, evidence: t.slice(0, 120), question_topics: qTopics };
    }
    if (hedged && !ACCEPT.test(t)) return { intent: "UNCLEAR", fee: null, off_brief_terms: [], confidence: 0.4, evidence: ev(HEDGE) };
    // A refusal that repeats our fee ("I can't say yes to 10000") must never confirm.
    if (amounts.fee === offer && (isHollowYes(t) || hedged)) return { intent: "UNCLEAR", fee: null, off_brief_terms: [], confidence: 0.4, evidence: t.slice(0, 80) };
    const intent = amounts.fee === offer ? "ACCEPT" : "COUNTER_FEE";
    const raw = amounts.all.find((a) => a.value === amounts.fee && !a.excluded)?.raw ?? String(amounts.fee);
    return { intent, fee: amounts.fee, off_brief_terms: [], confidence: 0.85, evidence: raw };
  }

  const declined = DECLINE.test(t);
  const accepted = ACCEPT.test(t);
  const topics = detectQuestion(t);
  if (declined && !accepted) return { intent: "DECLINE", fee: null, off_brief_terms: [], confidence: 0.85, evidence: ev(DECLINE) };
  // "Yes, what's the deadline?" is a yes (the confirmation recaps the deadline anyway).
  if (accepted && !declined && !hedged && !isHollowYes(t) && !(topics.length && /\?\s*$/.test(t) && !/\b(yes|haan|sure|deal|done)\b/i.test(t))) {
    return { intent: "ACCEPT", fee: null, off_brief_terms: [], confidence: 0.85, evidence: ev(ACCEPT) };
  }
  if (topics.length) {
    const q = t.split(/(?<=[?.!])\s+/).find((s) => s.includes("?")) ?? t.slice(0, 80);
    return { intent: "QUESTION", fee: null, off_brief_terms: [], confidence: 0.8, evidence: q.trim().slice(0, 120), question_topics: topics };
  }
  return { intent: "UNCLEAR", fee: null, off_brief_terms: [], confidence: 0.4, evidence: t.slice(0, 80) };
}
