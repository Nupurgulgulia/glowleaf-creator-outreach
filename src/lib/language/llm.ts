/**
 * Which language model reads replies and drafts emails. Anthropic (Claude) when ANTHROPIC_API_KEY is set, otherwise
 * Google Gemini when GEMINI_API_KEY (or gemini_api_key / GOOGLE_API_KEY) is set, otherwise none (rules + templates).
 * LLM_PROVIDER=anthropic|gemini|none forces a choice.
 *
 * Gemini is called over its REST API with a JSON response schema, so the output is structured like Claude's.
 */
export type LlmProvider = "anthropic" | "gemini";

/** The Gemini key, with any whitespace or wrapping quotes from a copy-paste removed. */
export function geminiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY || process.env.gemini_api_key || process.env.GOOGLE_API_KEY || "";
  const key = raw.trim().replace(/^["']|["']$/g, "").trim();
  return key || null;
}

export function llmProvider(): LlmProvider | null {
  const forced = process.env.LLM_PROVIDER?.trim().toLowerCase();
  if (forced === "none") return null;
  if (forced === "anthropic") return process.env.ANTHROPIC_API_KEY ? "anthropic" : null;
  if (forced === "gemini") return geminiKey() ? "gemini" : null;
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (geminiKey()) return "gemini";
  return null;
}

/** Gemini model ids to try, in order: GEMINI_MODEL first, then the current Flash alias, then a pinned Flash. */
function geminiModels(preferred?: string): string[] {
  return [...new Set([preferred, process.env.GEMINI_MODEL, "gemini-flash-latest", "gemini-2.5-flash"].filter((m): m is string => Boolean(m)))];
}

export function geminiModelName(): string {
  return geminiModels()[0];
}

/** A small subset of OpenAPI schema, as Gemini's responseSchema expects. */
export type GeminiSchema =
  | { type: "STRING"; enum?: string[]; nullable?: boolean }
  | { type: "NUMBER" | "INTEGER" | "BOOLEAN"; nullable?: boolean }
  | { type: "ARRAY"; items: GeminiSchema }
  | { type: "OBJECT"; properties: Record<string, GeminiSchema>; required?: string[] };

/** Overridable in tests. */
export const llmRuntime = { fetch: (...a: Parameters<typeof fetch>) => fetch(...a) };

/**
 * One structured call to Gemini. Returns the parsed JSON object, or null on any failure (timeout, HTTP error, safety
 * block, unparseable output); callers fall back to rules or templates. A 404 for a model id tries the next model.
 */
export async function geminiJson<T>(opts: { system: string; user: string; schema: GeminiSchema; temperature?: number; timeoutMs?: number; maxTokens?: number }): Promise<T | null> {
  const key = geminiKey();
  if (!key) return null;
  for (const model of geminiModels()) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20_000);
    try {
      const res = await llmRuntime.fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        signal: ctrl.signal,
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: opts.system }] },
          contents: [{ role: "user", parts: [{ text: opts.user }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: opts.schema,
            temperature: opts.temperature ?? 0.2,
            maxOutputTokens: opts.maxTokens ?? 4096,
          },
        }),
      });
      if (res.status === 404) continue; // model id not available on this key; try the next one
      if (!res.ok) {
        console.warn(`[gemini] ${model} HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
        return null;
      }
      const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[] };
      const cand = body.candidates?.[0];
      if (!cand || (cand.finishReason && !["STOP", "MAX_TOKENS"].includes(cand.finishReason))) return null;
      const text = (cand.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
      if (!text) return null;
      return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "")) as T;
    } catch (e) {
      console.warn(`[gemini] ${model} call failed: ${(e as Error).message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}
