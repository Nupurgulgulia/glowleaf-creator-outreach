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
  /\b(maybe|may be|let me (see|think|check)|i'?ll (think|see|check|get back)|get back to you|not sure|unsure|depends|might|possibly|perhaps|hmm+|let me know|thinking about it|will confirm later|soch|dekhte)\b/i;

export function detectOffBrief(text: string): string[] {
  const terms: string[] = [];
  const ex = text.match(EXCLUSIVITY);
  if (ex) terms.push("exclusivity");
  const ad = text.match(AD_REUSE);
  if (ad) terms.push(`content reuse in ads ("${ad[0]}")`);
  return terms;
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
  if (terms.length) return { intent: "OFF_BRIEF_TERMS", fee: amounts.fee, off_brief_terms: terms, confidence: 0.9, evidence: ev(EXCLUSIVITY.test(t) ? EXCLUSIVITY : AD_REUSE) };

  const hedged = HEDGE.test(t);
  if (amounts.ambiguous) return { intent: "UNCLEAR", fee: null, off_brief_terms: [], confidence: 0.4, evidence: amounts.ambiguity ?? "" };

  if (amounts.fee !== null) {
    if (hedged && !ACCEPT.test(t)) return { intent: "UNCLEAR", fee: null, off_brief_terms: [], confidence: 0.4, evidence: ev(HEDGE) };
    const intent = amounts.fee === offer ? "ACCEPT" : "COUNTER_FEE";
    const raw = amounts.all.find((a) => a.value === amounts.fee && !a.excluded)?.raw ?? String(amounts.fee);
    return { intent, fee: amounts.fee, off_brief_terms: [], confidence: 0.85, evidence: raw };
  }

  const declined = DECLINE.test(t);
  const accepted = ACCEPT.test(t);
  if (declined && !accepted) return { intent: "DECLINE", fee: null, off_brief_terms: [], confidence: 0.85, evidence: ev(DECLINE) };
  if (accepted && !declined && !hedged) return { intent: "ACCEPT", fee: null, off_brief_terms: [], confidence: 0.85, evidence: ev(ACCEPT) };
  return { intent: "UNCLEAR", fee: null, off_brief_terms: [], confidence: 0.4, evidence: t.slice(0, 80) };
}
