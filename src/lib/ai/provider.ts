import type { AiStatus } from "@/lib/types";

export type ProviderKind =
  | "openai"
  | "openrouter"
  | "groq"
  | "gemini"
  | "anthropic";

export type ModelProvider = {
  kind: ProviderKind;
  engineLabel: string;
  model: string;
  endpoint: string;
  apiKey: string;
  style: "openai" | "anthropic";
  extraHeaders?: Record<string, string>;
  /** Extra request fields that keep replies quick and limit what one costs. */
  tuning: Record<string, unknown>;
};

/** Thinking counts against this too, so it leaves room for both. */
const MAX_OUTPUT_TOKENS = 8000;

function envValue(name: string): string {
  return (process.env[name] ?? "").trim();
}

function noTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function openAiCompatible(
  kind: ProviderKind,
  engineLabel: string,
  apiKey: string,
  baseUrl: string,
  model: string,
  tuning: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): ModelProvider {
  return {
    kind,
    engineLabel,
    model,
    endpoint: `${noTrailingSlash(baseUrl)}/chat/completions`,
    apiKey,
    style: "openai",
    extraHeaders,
    tuning,
  };
}

/**
 * Resolve the first connected provider from server-side environment variables.
 * Nothing here is ever exposed to the browser: only the label and model name
 * leave the server via /api/ai/status.
 */
export function getProvider(): ModelProvider | null {
  const openaiKey = envValue("OPENAI_API_KEY");
  if (openaiKey) {
    return openAiCompatible(
      "openai",
      "OpenAI",
      openaiKey,
      envValue("OPENAI_BASE_URL") || "https://api.openai.com/v1",
      envValue("OPENAI_MODEL") || "gpt-6-luna",
      { max_completion_tokens: MAX_OUTPUT_TOKENS, reasoning_effort: "low" },
    );
  }

  const openrouterKey = envValue("OPENROUTER_API_KEY");
  if (openrouterKey) {
    return openAiCompatible(
      "openrouter",
      "OpenRouter",
      openrouterKey,
      envValue("OPENROUTER_BASE_URL") || "https://openrouter.ai/api/v1",
      envValue("OPENROUTER_MODEL") || "openai/gpt-6-luna",
      { max_tokens: MAX_OUTPUT_TOKENS, reasoning: { effort: "low" } },
      {
        "HTTP-Referer": envValue("OPENROUTER_SITE_URL") || "http://localhost:3000",
        "X-Title": "DocUnfold PDF",
      },
    );
  }

  const groqKey = envValue("GROQ_API_KEY");
  if (groqKey) {
    return openAiCompatible(
      "groq",
      "Groq",
      groqKey,
      envValue("GROQ_BASE_URL") || "https://api.groq.com/openai/v1",
      envValue("GROQ_MODEL") || "openai/gpt-oss-120b",
      { max_completion_tokens: MAX_OUTPUT_TOKENS, reasoning_effort: "low" },
    );
  }

  const geminiKey = envValue("GEMINI_API_KEY") || envValue("GOOGLE_GENERATIVE_AI_API_KEY");
  if (geminiKey) {
    return openAiCompatible(
      "gemini",
      "Gemini",
      geminiKey,
      envValue("GEMINI_BASE_URL") ||
        "https://generativelanguage.googleapis.com/v1beta/openai",
      envValue("GEMINI_MODEL") || "gemini-3.5-flash-lite",
      { max_tokens: MAX_OUTPUT_TOKENS, reasoning_effort: "low" },
    );
  }

  const anthropicKey = envValue("ANTHROPIC_API_KEY");
  if (anthropicKey) {
    return {
      kind: "anthropic",
      engineLabel: "Anthropic",
      model: envValue("ANTHROPIC_MODEL") || "claude-haiku-5-5",
      endpoint:
        envValue("ANTHROPIC_BASE_URL") || "https://api.anthropic.com/v1/messages",
      apiKey: anthropicKey,
      style: "anthropic",
      tuning: { max_tokens: MAX_OUTPUT_TOKENS, output_config: { effort: "low" } },
    };
  }

  return null;
}

export function getAiStatus(): AiStatus {
  const provider = getProvider();
  if (!provider) {
    return {
      engine: "local",
      label: "Local engine",
      generative: false,
      model: null,
      hint: "The built-in engine handles polish, tone, shortening, summaries, plain language, lists, casing, styling, find-and-replace, and date changes — shift, set, re-year, or reformat every date in, say, a statement — and keeps numbers or names when you ask it to. Connect a model key on the server for freeform rewrites, drafting, and translation.",
    };
  }
  return {
    engine: provider.kind,
    label: provider.engineLabel,
    generative: true,
    model: provider.model,
    hint: `${provider.engineLabel} (${provider.model}) is connected. Freeform rewrites, drafting, translation, and longer edits are available — and stated limits like keeping numbers unchanged are checked before anything is proposed.`,
  };
}

type OpenAiPayload = {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  error?: { message?: string };
};

type AnthropicPayload = {
  content?: Array<{ type?: string; text?: string }>;
  error?: { message?: string };
};

/**
 * Make one model call. The caller is responsible for keeping prompts inside
 * the provider's context window and for validating the returned JSON.
 */
export async function callModel(
  provider: ModelProvider,
  system: string,
  user: string,
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 40_000);
  const messages = [{ role: "user", content: user }];
  const headers: Record<string, string> =
    provider.style === "anthropic"
      ? { "x-api-key": provider.apiKey, "anthropic-version": "2023-06-01" }
      : { Authorization: `Bearer ${provider.apiKey}`, ...provider.extraHeaders };

  const send = (tuning: Record<string, unknown>) =>
    fetch(provider.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(
        provider.style === "anthropic"
          ? { model: provider.model, max_tokens: 4096, system, messages, ...tuning }
          : {
              model: provider.model,
              messages: [{ role: "system", content: system }, ...messages],
              ...tuning,
            },
      ),
      signal: controller.signal,
      cache: "no-store",
    });

  try {
    let response = await send(provider.tuning);
    if (response.status === 400) {
      // A model chosen with *_MODEL may not take a reasoning effort, or even
      // the output cap, so give up one at a time.
      const { max_tokens, max_completion_tokens } = provider.tuning;
      response = await send({ max_tokens, max_completion_tokens });
      if (response.status === 400) response = await send({});
    }

    if (!response.ok) {
      throw new Error(`${provider.engineLabel} responded with ${response.status}`);
    }

    if (provider.style === "anthropic") {
      const payload = (await response.json()) as AnthropicPayload;
      const text = (payload.content ?? [])
        .filter((part) => part.type === "text" && typeof part.text === "string")
        .map((part) => part.text as string)
        .join("\n");
      if (!text.trim()) throw new Error("The model returned an empty response");
      return text;
    }

    const payload = (await response.json()) as OpenAiPayload;
    const content = payload.choices?.[0]?.message?.content;
    let text = "";
    if (typeof content === "string") {
      text = content;
    } else if (Array.isArray(content)) {
      text = content
        .map((part) => (typeof part?.text === "string" ? part.text : ""))
        .join("\n");
    }
    if (!text.trim()) throw new Error("The model returned an empty response");
    return text;
  } finally {
    clearTimeout(timeout);
  }
}
