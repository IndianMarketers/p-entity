/**
 * AI provider abstraction. All calls are server-side; API keys come from environment variables only.
 * Providers: OpenAI, Gemini, Anthropic, Ollama (local). "none" means AI generation is unavailable,
 * and the UI offers the manual structured-import fallback instead.
 */

export type ProviderName = "none" | "openai" | "gemini" | "anthropic" | "ollama" | "groq";

const GROQ_BASE = "https://api.groq.com/openai/v1";

export interface StructuredRequest {
  system: string;
  user: string;
  model?: string;
  maxOutputTokens?: number;
  temperature?: number;
  /** Ask the provider for web search grounding (only Gemini supported; others reject). */
  grounding?: boolean;
}

export interface StructuredResponse {
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
  model: string;
  groundingSources?: Array<{ url: string; title: string }>;
}

export interface ProviderStatus {
  provider: ProviderName;
  configured: boolean;
  model: string;
  embeddingModel: string | null;
  supportsEmbeddings: boolean;
  supportsGrounding: boolean;
  missing: string[];
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public retryable: boolean,
    public status?: number,
    /** How long the provider asked us to wait before retrying (rate limits). */
    public retryAfterMs?: number,
  ) {
    super(message);
  }
}

/** Reads the provider's requested wait from a Retry-After header or a "try again in 16.8s / 1m2s / 450ms" message. */
export function parseRetryAfter(header: string | null, body: string): number | undefined {
  if (header) {
    const secs = Number(header);
    if (Number.isFinite(secs) && secs >= 0) return Math.ceil(secs * 1000);
  }
  const m = body.match(/try again in\s+((?:\d+(?:\.\d+)?(?:ms|h|m|s))+)/i);
  if (!m) return undefined;
  let ms = 0;
  for (const [, n, unit] of m[1].matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    const v = Number(n);
    ms += unit === "ms" ? v : unit === "s" ? v * 1000 : unit === "m" ? v * 60000 : v * 3600000;
  }
  return ms > 0 ? Math.ceil(ms) : undefined;
}

const DEFAULT_MODELS: Record<Exclude<ProviderName, "none">, string> = {
  openai: "gpt-4.1-mini",
  // "latest" alias: Google retires dated model names for new keys (gemini-2.5-flash is no longer offered)
  gemini: "gemini-flash-latest",
  anthropic: "claude-sonnet-5-5",
  ollama: "llama3.1",
  groq: "openai/gpt-oss-120b",
};
const DEFAULT_EMBED: Partial<Record<ProviderName, string>> = {
  openai: "text-embedding-3-small",
  gemini: "gemini-embedding-001",
  ollama: "nomic-embed-text",
};

export interface ProviderConfig {
  provider: ProviderName;
  model?: string;
  embeddingModel?: string;
}

export function envProviderConfig(): ProviderConfig {
  return {
    provider: ((process.env.AI_PROVIDER || "none").toLowerCase() as ProviderName) ?? "none",
    model: process.env.AI_MODEL || undefined,
    embeddingModel: process.env.AI_EMBEDDING_MODEL || undefined,
  };
}

export function providerStatus(cfg: ProviderConfig): ProviderStatus {
  const p = cfg.provider;
  const missing: string[] = [];
  if (p === "openai" && !process.env.OPENAI_API_KEY) missing.push("OPENAI_API_KEY");
  if (p === "gemini" && !process.env.GEMINI_API_KEY) missing.push("GEMINI_API_KEY");
  if (p === "anthropic" && !process.env.ANTHROPIC_API_KEY) missing.push("ANTHROPIC_API_KEY");
  if (p === "ollama" && !process.env.OLLAMA_BASE_URL) missing.push("OLLAMA_BASE_URL");
  if (p === "groq" && !process.env.GROQ_API_KEY) missing.push("GROQ_API_KEY");
  const model = p === "none" ? "" : cfg.model || DEFAULT_MODELS[p];
  const supportsEmbeddings = p === "openai" || p === "gemini" || p === "ollama";
  return {
    provider: p,
    configured: p !== "none" && missing.length === 0,
    model,
    embeddingModel: supportsEmbeddings ? cfg.embeddingModel || DEFAULT_EMBED[p] || null : null,
    supportsEmbeddings,
    supportsGrounding: p === "gemini" && process.env.RESEARCH_PROVIDER === "gemini_grounding",
    missing,
  };
}

async function postJson(url: string, body: unknown, headers: Record<string, string>, timeoutMs = 120000) {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    throw new ProviderError(`Network error contacting AI provider: ${(e as Error).message}${cause ? ` (${cause.code ?? ""} ${cause.message ?? ""})`.trimEnd() : ""}`, true);
  }
  const text = await res.text();
  if (!res.ok) {
    let retryable = res.status === 429 || res.status >= 500;
    let msg = text.slice(0, 500);
    try {
      const j = JSON.parse(text);
      msg = j.error?.message ?? j.message ?? msg;
    } catch {
      /* keep raw */
    }
    // JSON-mode rejections (model produced invalid JSON) are transient: retry the batch
    if (res.status === 400 && /validate JSON|json_validate_failed/i.test(text)) retryable = true;
    const retryAfterMs = res.status === 429 ? parseRetryAfter(res.headers.get("retry-after"), text) : undefined;
    throw new ProviderError(`Provider HTTP ${res.status}: ${msg}`, retryable, res.status, retryAfterMs);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError("Provider returned a non-JSON HTTP body.", true);
  }
}

export async function generateStructured(cfg: ProviderConfig, req: StructuredRequest): Promise<StructuredResponse> {
  const st = providerStatus(cfg);
  if (!st.configured) throw new ProviderError(`AI provider not configured (${st.provider}${st.missing.length ? `; missing ${st.missing.join(", ")}` : ""}).`, false);
  const model = req.model || st.model;
  let maxTokens = req.maxOutputTokens ?? 8000;
  if (st.provider === "groq") {
    // Groq counts prompt + requested output against its tokens-per-minute limit (8,000 on the free tier):
    // asking for more than fits makes every attempt fail with 413, so ask only for what fits.
    const tpm = Number(process.env.GROQ_TPM_LIMIT) || 8000;
    const promptTokens = Math.ceil((req.system.length + req.user.length) / 3.5);
    maxTokens = Math.max(1024, Math.min(maxTokens, tpm - promptTokens - 200));
  }
  const temperature = req.temperature ?? 0.2;
  if (req.grounding && !st.supportsGrounding) throw new ProviderError("Search grounding is not available for the configured provider.", false);

  switch (st.provider) {
    case "groq":
    case "openai": {
      // Groq exposes an OpenAI-compatible chat completions endpoint
      const isGroq = st.provider === "groq";
      const base = (isGroq ? GROQ_BASE : process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
      const key = isGroq ? process.env.GROQ_API_KEY : process.env.OPENAI_API_KEY;
      const j = await postJson(
        `${base}/chat/completions`,
        {
          model,
          temperature,
          max_completion_tokens: maxTokens,
          response_format: { type: "json_object" },
          // "medium" thinks before answering (better judgement); AI_REASONING_EFFORT=low|medium|high overrides
          ...(isGroq && /gpt-oss/i.test(model) ? { reasoning_effort: process.env.AI_REASONING_EFFORT || "medium" } : {}),
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.user },
          ],
        },
        { authorization: `Bearer ${key}` },
      );
      return {
        text: j.choices?.[0]?.message?.content ?? "",
        inputTokens: j.usage?.prompt_tokens ?? null,
        outputTokens: j.usage?.completion_tokens ?? null,
        model: j.model ?? model,
      };
    }
    case "anthropic": {
      const j = await postJson(
        "https://api.anthropic.com/v1/messages",
        {
          model,
          max_tokens: maxTokens,
          temperature,
          system: req.system,
          messages: [{ role: "user", content: req.user + "\n\nRespond with a single JSON object only." }],
        },
        { "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" },
      );
      const text = (j.content ?? [])
        .filter((c: { type: string }) => c.type === "text")
        .map((c: { text: string }) => c.text)
        .join("");
      return { text, inputTokens: j.usage?.input_tokens ?? null, outputTokens: j.usage?.output_tokens ?? null, model: j.model ?? model };
    }
    case "gemini": {
      const body: Record<string, unknown> = {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: "user", parts: [{ text: req.user }] }],
        generationConfig: { temperature, maxOutputTokens: maxTokens, ...(req.grounding ? {} : { responseMimeType: "application/json" }) },
      };
      if (req.grounding) body.tools = [{ google_search: {} }];
      const j = await postJson(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        body,
        { "x-goog-api-key": process.env.GEMINI_API_KEY! },
      );
      const cand = j.candidates?.[0];
      const text = (cand?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
      const chunks = cand?.groundingMetadata?.groundingChunks ?? [];
      const groundingSources = chunks
        .map((c: { web?: { uri?: string; title?: string } }) => ({ url: c.web?.uri ?? "", title: c.web?.title ?? "" }))
        .filter((s: { url: string }) => s.url);
      return {
        text,
        inputTokens: j.usageMetadata?.promptTokenCount ?? null,
        outputTokens: j.usageMetadata?.candidatesTokenCount ?? null,
        model,
        groundingSources,
      };
    }
    case "ollama": {
      const base = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
      const j = await postJson(
        `${base}/api/chat`,
        {
          model,
          stream: false,
          format: "json",
          options: { temperature },
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.user },
          ],
        },
        {},
        300000,
      );
      return { text: j.message?.content ?? "", inputTokens: j.prompt_eval_count ?? null, outputTokens: j.eval_count ?? null, model };
    }
    default:
      throw new ProviderError("No AI provider configured.", false);
  }
}

export async function generateEmbeddings(cfg: ProviderConfig, texts: string[]): Promise<number[][]> {
  const st = providerStatus(cfg);
  if (!st.configured || !st.supportsEmbeddings || !st.embeddingModel) throw new ProviderError("Embeddings are not available for the configured provider.", false);
  const model = st.embeddingModel;
  if (st.provider === "openai") {
    const base = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
    const j = await postJson(`${base}/embeddings`, { model, input: texts }, { authorization: `Bearer ${process.env.OPENAI_API_KEY}` });
    return j.data.map((d: { embedding: number[] }) => d.embedding);
  }
  if (st.provider === "gemini") {
    const j = await postJson(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:batchEmbedContents`,
      { requests: texts.map((t) => ({ model: `models/${model}`, content: { parts: [{ text: t }] } })) },
      { "x-goog-api-key": process.env.GEMINI_API_KEY! },
    );
    return j.embeddings.map((e: { values: number[] }) => e.values);
  }
  const base = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
  const j = await postJson(`${base}/api/embed`, { model, input: texts }, {});
  return j.embeddings;
}

export async function checkConnectivity(cfg: ProviderConfig): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const t0 = Date.now();
  try {
    const r = await generateStructured(cfg, {
      system: "You are a connectivity check. Reply with JSON only.",
      user: 'Return exactly {"ok": true}',
      maxOutputTokens: 1000, // reasoning models spend tokens before answering
    });
    const parsed = extractJson(r.text) as { ok?: boolean } | null;
    return { ok: !!parsed?.ok, message: parsed?.ok ? `Connected (${r.model}).` : `Unexpected reply: ${r.text.slice(0, 120)}`, latencyMs: Date.now() - t0 };
  } catch (e) {
    return { ok: false, message: (e as Error).message, latencyMs: Date.now() - t0 };
  }
}

/**
 * Undo the damage that copying an answer out of a chat app / rich-text editor often does:
 * HTML entities (&#x20; &nbsp; ...), markdown escapes (\[ \_ \*), a backslash at the end of
 * every line, non-breaking / zero-width spaces.
 */
export function cleanPastedJson(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/[   ]/g, " ")
    .replace(/[​-‍﻿]/g, "")
    .replace(/\\[ \t]*(\r?\n)/g, "$1") // markdown hard line breaks: "{\" at line end
    .replace(/(?<!\\)\\([[\]_*#`~>!+\-.(){}|])/g, "$1"); // markdown escapes - never valid JSON escapes
}

/** Last resort: curly quotes -> straight quotes, trailing commas removed. */
function relaxJson(text: string): string {
  return text.replace(/[“”„″]/g, '"').replace(/,\s*([}\]])/g, "$1");
}

/** Extract the first JSON object/array from a model reply (handles ```json fences, stray prose and copy-paste damage). */
export function extractJson(text: string): unknown {
  if (!text) return null;
  const strict = extractJsonStrict(text);
  if (strict !== null) return strict;
  const cleaned = cleanPastedJson(text);
  return extractJsonStrict(cleaned) ?? extractJsonStrict(relaxJson(cleaned));
}

function extractJsonStrict(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();
  try {
    return JSON.parse(candidate);
  } catch {
    /* fall through */
  }
  const start = candidate.search(/[[{]/);
  if (start < 0) return null;
  const open = candidate[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(candidate.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
