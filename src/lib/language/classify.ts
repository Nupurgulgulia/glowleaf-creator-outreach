/**
 * D2 reply classifier.
 *   1. deterministic opt-out rules (always win)
 *   2. amount parser
 *   3. Claude with a strict JSON schema (when configured)
 *   4. cross-checks: the fee must also be found by the parser, the evidence must be a quote from the reply
 *   5. rule-based fallback if the model errors, times out or refuses; low confidence becomes UNCLEAR
 * Off-brief terms found by the rules are always kept, so a model miss can never confirm an exclusivity deal.
 */
import type { Classification } from "@/lib/core/types";
import { readAmounts, type AmountReading } from "./amounts";
import { configuredClassifier, type ModelCall, type ReplyContext } from "./claude";
import { llmProvider } from "./llm";
import { classifyByRules, detectLanguage, detectOffBrief, detectQuestion, isOptOut } from "./rules";

export const MIN_CONFIDENCE = 0.6;

const modelSource = (): "claude" | "gemini" => (llmProvider() === "gemini" ? "gemini" : "claude");

export interface ClassifyResult {
  classification: Classification;
  source: "rules" | "claude" | "gemini" | "rules-fallback";
  notes: string[];
  amounts: AmountReading;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[‘’]/g, "'").trim();

export async function classifyReply(
  text: string,
  ctx: ReplyContext,
  opts: { isAuto?: boolean; model?: ModelCall | null } = {},
): Promise<ClassifyResult> {
  const r = await classifyCore(text, ctx, opts);
  // Language and question topics from the rules fill any gap the model left.
  const c = r.classification;
  c.language ??= detectLanguage(text);
  if (c.intent === "QUESTION" && !c.question_topics?.length) c.question_topics = detectQuestion(text);
  c.key_points ??= [];
  return r;
}

async function classifyCore(
  text: string,
  ctx: ReplyContext,
  opts: { isAuto?: boolean; model?: ModelCall | null } = {},
): Promise<ClassifyResult> {
  const amounts = readAmounts(text);
  const notes: string[] = [];
  const rules = classifyByRules(text, amounts, ctx.outstanding_offer);

  // 1. Opt-out is decided by rules, never by the model.
  if (isOptOut(text)) return { classification: rules, source: "rules", notes: ["opt-out phrase"], amounts };
  // Auto-replies (headers or wording) are ignored unless they also carry off-brief terms.
  if (opts.isAuto && detectOffBrief(text).length === 0) {
    return { classification: { intent: "AUTO_REPLY", fee: null, off_brief_terms: [], confidence: 1, evidence: "" }, source: "rules", notes: ["auto-reply"], amounts };
  }
  if (!text.trim()) return { classification: rules, source: "rules", notes: ["empty after cleaning"], amounts };

  const model = opts.model === undefined ? configuredClassifier() : opts.model;
  if (!model) return { classification: rules, source: "rules", notes: ["no model configured"], amounts };

  const m = await model(text, ctx);
  if (!m) return { classification: rules, source: "rules-fallback", notes: ["model unavailable; rules used"], amounts };

  const c: Classification = { ...m, off_brief_terms: [...(m.off_brief_terms ?? [])] };

  // Evidence must be a real quote, otherwise the model may be describing something that is not there.
  if (c.evidence && !norm(text).includes(norm(c.evidence))) {
    notes.push("evidence is not a quote from the reply; rules used");
    return { classification: rules, source: "rules-fallback", notes, amounts };
  }

  // The fee must be one the parser also found in the text.
  if (c.fee !== null) {
    const seen = amounts.all.some((a) => a.value === c.fee);
    if (!seen) {
      notes.push(`model fee ${c.fee} not found in the reply`);
      if (c.intent === "ACCEPT") c.fee = null; // a plain yes still confirms the outstanding offer
      else return { classification: { ...c, intent: "UNCLEAR", fee: null }, source: modelSource(), notes, amounts };
    } else if (!amounts.candidates.includes(c.fee)) {
      // Present in the text but only as an audience size or an amount the creator was rejecting.
      notes.push(`model fee ${c.fee} is not the creator's proposal in the text`);
      return { classification: { ...c, intent: "UNCLEAR", fee: null }, source: modelSource(), notes, amounts };
    }
  }
  if (c.intent === "COUNTER_FEE" && c.fee === null) notes.push("fee intent without a fee");

  // Rules-detected off-brief terms are never dropped.
  for (const t of detectOffBrief(text)) if (!c.off_brief_terms.some((x) => norm(x) === norm(t))) c.off_brief_terms.push(t);
  if (c.off_brief_terms.length && c.intent !== "OPT_OUT") c.intent = "OFF_BRIEF_TERMS";

  if (c.confidence < MIN_CONFIDENCE && c.intent !== "OFF_BRIEF_TERMS" && c.intent !== "OPT_OUT") {
    notes.push(`low confidence ${c.confidence}`);
    return { classification: { ...c, intent: "UNCLEAR", fee: null }, source: modelSource(), notes, amounts };
  }
  return { classification: c, source: modelSource(), notes, amounts };
}
