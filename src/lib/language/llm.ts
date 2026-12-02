/**
 * Which language model reads replies and drafts emails. Anthropic (Claude) when ANTHROPIC_API_KEY is set, otherwise
 * Google Gemini when GEMINI_API_KEY (or gemini_api_key / GOOGLE_API_KEY) is set, otherwise none (rules + templates).
 * LLM_PROVIDER=anthropic|gemini|none forces a choice.
 *
 * Gemini is called over its REST API with a JSON response schema, so the output is structured like Claude's.
 * The same key variable may hold an OpenRouter key ("sk-or-..."); the model is then reached through OpenRouter
 * (default google/gemini-3.8-flash, then newer-to-older Flash fallbacks; OPENROUTER_MODEL to pin one) with a JSON schema response format.
 */
export type LlmProvider = "anthropic" | "gemini";

/** The Gemini key, with any whitespace or wrapping quotes from a copy-paste removed. */
export function geminiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY || process.env.gemini_api_key || process.env.GOOGLE_API_KEY || process.env.OPENROUTER_API_KEY || "";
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

const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent";
const VERTEX_EXPRESS = "https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent";

/**
 * Where to send a request, in order. Vertex AI express-mode keys ("AQ." prefix) go to Vertex first; AI Studio keys
 * ("AIza") go to the Gemini API first. Each endpoint is tried with its usual model ids.
 */
function geminiTargets(key: string): { endpoint: string; model: string }[] {
  const studio = geminiModels().map((model) => ({ endpoint: GEMINI_API, model }));
  const vertex = [...new Set([process.env.GEMINI_MODEL, "gemini-2.5-flash", "gemini-2.0-flash-001"].filter((m): m is string => Boolean(m)))].map((model) => ({ endpoint: VERTEX_EXPRESS, model }));
  return key.startsWith("AQ.") ? [...vertex, ...studio] : [...studio, ...vertex];
}

/** Gemini model ids to try, in order: GEMINI_MODEL first, then the current Flash alias, then a pinned Flash. */
function geminiModels(preferred?: string): string[] {
  return [...new Set([preferred, process.env.GEMINI_MODEL, "gemini-flash-latest", "gemini-2.5-flash"].filter((m): m is string => Boolean(m)))];
}

const isOpenRouterKey = (key: string) => key.startsWith("sk-or-");

/** OpenRouter retires models; these are tried in order, and the first one that answers is remembered. */
const OPENROUTER_FALLBACKS = ["google/gemini-3.8-flash", "google/gemini-3.7-flash", "google/gemini-3.5-flash", "google/gemini-3-flash-preview"];
let workingOpenRouterModel: string | null = null;

export function openRouterModels(): string[] {
  return [...new Set([process.env.OPENROUTER_MODEL?.trim(), workingOpenRouterModel, ...OPENROUTER_FALLBACKS].filter((m): m is string => Boolean(m)))];
}

export function openRouterModel(): string {
  return openRouterModels()[0];
}

/** Tests only. */
export function resetOpenRouterModel() {
  workingOpenRouterModel = null;
}

export function geminiModelName(): string {
  const key = geminiKey();
  if (key && isOpenRouterKey(key)) return openRouterModel();
  return key ? geminiTargets(key)[0].model : geminiModels()[0];
}

/** Gemini-style schema -> standard JSON Schema (for OpenRouter's json_schema response format). */
export function toJsonSchema(sch: GeminiSchema): Record<string, unknown> {
  switch (sch.type) {
    case "OBJECT":
      return { type: "object", properties: Object.fromEntries(Object.entries(sch.properties).map(([k, v]) => [k, toJsonSchema(v)])), required: sch.required ?? Object.keys(sch.properties), additionalProperties: false };
    case "ARRAY":
      return { type: "array", items: toJsonSchema(sch.items) };
    case "STRING":
      return sch.enum ? { type: sch.nullable ? ["string", "null"] : "string", enum: sch.enum } : { type: sch.nullable ? ["string", "null"] : "string" };
    default: {
      const t = sch.type.toLowerCase();
      return { type: sch.nullable ? [t, "null"] : t };
    }
  }
}

type OpenRouterOpts = { system: string; user: string; schema: GeminiSchema; temperature?: number; timeoutMs?: number; maxTokens?: number };

/**
 * One structured call through OpenRouter. A model OpenRouter no longer serves (404) moves on to the next one in
 * openRouterModels(); the model that works is remembered for later calls.
 */
async function openRouterJson<T>(key: string, opts: OpenRouterOpts): Promise<T | null> {
  for (const model of openRouterModels()) {
    const r = await openRouterCall<T>(key, model, opts);
    if (r === "model_gone") continue;
    if (r !== null) workingOpenRouterModel = model;
    return r;
  }
  console.warn(`[openrouter] none of ${openRouterModels().join(", ")} is available; set OPENROUTER_MODEL to a current model id`);
  return null;
}

async function openRouterCall<T>(key: string, model: string, opts: OpenRouterOpts): Promise<T | null | "model_gone"> {
  const formats: Record<string, unknown>[] = [
    { type: "json_schema", json_schema: { name: "result", strict: true, schema: toJsonSchema(opts.schema) } },
    { type: "json_object" },
  ];
  for (const response_format of formats) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 25_000);
    try {
      const res = await llmRuntime.fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        signal: ctrl.signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${key}`,
          "x-title": "Glowleaf Creator Outreach",
          ...(process.env.APP_URL ? { "http-referer": process.env.APP_URL } : {}),
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: `${opts.system}\n\nRespond with one JSON object only, matching this JSON schema:\n${JSON.stringify(toJsonSchema(opts.schema))}` },
            { role: "user", content: opts.user },
          ],
          response_format,
          temperature: opts.temperature ?? 0.2,
          max_tokens: opts.maxTokens ?? 4096,
        }),
      });
      if (res.status === 400 && response_format.type === "json_schema") continue; // model without schema support
      if (res.status === 404) {
        console.warn(`[openrouter] ${model} is not available any more; trying the next model`);
        return "model_gone";
      }
      if (!res.ok) {
        console.warn(`[openrouter] ${model} HTTP ${res.status}: ${(await res.text()).replace(/\s+/g, " ").slice(0, 300)}`);
        return null;
      }
      const out = (await res.json()) as { choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[] };
      const text = out.choices?.[0]?.message?.content?.trim();
      if (!text) return null;
      return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "")) as T;
    } catch (e) {
      console.warn(`[openrouter] ${model} call failed: ${(e as Error).message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/** A small subset of OpenAPI schema, as Gemini's responseSchema expects. */
export type GeminiSchema =
  | { type: "STRING"; enum?: string[]; nullable?: boolean }
  | { type: "NUMBER" | "INTEGER" | "BOOLEAN"; nullable?: boolean }
  | { type: "ARRAY"; items: GeminiSchema }
  | { type: "OBJECT"; properties: Record<string, GeminiSchema>; required?: string[] };

type AuthMode = "header" | "bearer" | "query";
let workingAuth: AuthMode | null = null;

/** Overridable in tests. */
export const llmRuntime = { fetch: (...a: Parameters<typeof fetch>) => fetch(...a) };

/**
 * One structured call to Gemini. Returns the parsed JSON object, or null on any failure (timeout, HTTP error, safety
 * block, unparseable output); callers fall back to rules or templates. A 404 for a model id tries the next model.
 */
export async function geminiJson<T>(opts: { system: string; user: string; schema: GeminiSchema; temperature?: number; timeoutMs?: number; maxTokens?: number }): Promise<T | null> {
  const key = geminiKey();
  if (!key) return null;
  if (isOpenRouterKey(key)) return openRouterJson<T>(key, opts);
  const shape = `key starts "${key.slice(0, 4)}", ${key.length} chars`;
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: [{ role: "user", parts: [{ text: opts.user }] }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: opts.schema,
      temperature: opts.temperature ?? 0.2,
      maxOutputTokens: opts.maxTokens ?? 4096,
    },
  });
  const targets = geminiTargets(key);
  for (const { endpoint, model } of targets) {
    // Standard AI Studio keys go in x-goog-api-key; some credentials are only accepted as a Bearer token or as ?key=.
    // The first mode that works is remembered for later calls.
    const modes = [...new Set([workingAuth, "header", "bearer", "query"].filter((m): m is AuthMode => Boolean(m)))];
    let modelMissing = false;
    for (const mode of modes) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20_000);
      try {
        const base = endpoint.replace("{model}", encodeURIComponent(model));
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (mode === "header") headers["x-goog-api-key"] = key;
        if (mode === "bearer") headers["authorization"] = `Bearer ${key}`;
        const url = mode === "query" ? `${base}?key=${encodeURIComponent(key)}` : base;
        const res = await llmRuntime.fetch(url, { method: "POST", signal: ctrl.signal, headers, body });
        if (res.status === 404) {
          modelMissing = true;
          break; // model id not available on this key; try the next model
        }
        if (res.status === 401 || res.status === 403 || (res.status === 400 && mode !== "query")) {
          const detail = (await res.text()).slice(0, 400);
          if (/API_KEY_INVALID|ACCESS_TOKEN_TYPE_UNSUPPORTED|UNAUTHENTICATED|PERMISSION_DENIED|invalid authentication|API key not valid/i.test(detail)) {
            console.warn(`[gemini] ${model} rejected the credential via ${mode} (${shape}): ${detail.replace(/\s+/g, " ").slice(0, 220)}`);
            continue; // try the next way of sending it
          }
          console.warn(`[gemini] ${model} HTTP ${res.status} via ${mode}: ${detail.replace(/\s+/g, " ").slice(0, 220)}`);
          return null;
        }
        if (!res.ok) {
          console.warn(`[gemini] ${model} HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
          return null;
        }
        workingAuth = mode;
        const out = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[] };
        const cand = out.candidates?.[0];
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
    if (!modelMissing) console.warn(`[gemini] ${new URL(endpoint.replace("{model}", "m")).host} did not accept the credential (${shape})`);
  }
  console.warn(`[gemini] no endpoint accepted the credential (${shape}). Use an AI Studio key (AIza...) or a Vertex AI express key (AQ....).`);
  return null;
}
