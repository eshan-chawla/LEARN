import { getAskAiModelConfig, type AskAiModel } from '@/lib/ask-ai/models';

export interface AskAiFunctionDeclaration {
  name: string;
  description: string;
  parameters: {
    type: string;
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface AskAiFunctionCall {
  id?: string;
  name: string;
  args?: Record<string, unknown>;
}

export interface AskAiContentPart {
  text?: string;
  functionCall?: AskAiFunctionCall;
  functionResponse?: {
    id?: string;
    name: string;
    response: {
      result: string;
    };
  };
}

export interface AskAiContent {
  role: 'user' | 'model';
  parts: AskAiContentPart[];
}

/**
 * Token usage of one model call, as the provider reports it. `outputTokens` is the visible answer;
 * `thoughtsTokens` is thinking/reasoning output, which providers bill as output.
 */
export interface AskAiUsage {
  promptTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  totalTokens: number;
  /** The provider's own charge for the call in USD, when it reports one (e.g. Featherless pay-as-you-go). */
  costUsd?: number;
}

export interface AskAiModelResponse {
  text: string;
  functionCall?: AskAiFunctionCall;
  content?: AskAiContent;
  /** Absent when the provider sent no usage block. */
  usage?: AskAiUsage;
  /**
   * The model the provider reports answering (Gemini `modelVersion`, OpenAI-style `model`). It
   * can differ from the one requested: Google routes deprecated ids to replacement models.
   */
  servedModel?: string;
}

/** A provider HTTP error. `status` lets callers tell rate limits and outages from bad requests. */
export class AskAiHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'AskAiHttpError';
  }
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

/** Gemini `usageMetadata`. candidatesTokenCount excludes thinking, which comes as thoughtsTokenCount. */
export function parseGeminiUsage(metadata: unknown): AskAiUsage | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const m = metadata as Record<string, unknown>;
  const promptTokens = count(m.promptTokenCount);
  const outputTokens = count(m.candidatesTokenCount);
  const thoughtsTokens = count(m.thoughtsTokenCount);
  return { promptTokens, outputTokens, thoughtsTokens, totalTokens: count(m.totalTokenCount) || promptTokens + outputTokens + thoughtsTokens };
}

/**
 * OpenAI-style `usage`. completion_tokens includes any reasoning tokens, so they are split out to
 * match the Gemini fields. `cost` is a Featherless extension (USD, omitted on subscription plans).
 */
export function parseOpenAiUsage(usage: unknown): AskAiUsage | undefined {
  if (!usage || typeof usage !== 'object') return undefined;
  const u = usage as Record<string, unknown>;
  const details = (u.completion_tokens_details ?? {}) as Record<string, unknown>;
  const promptTokens = count(u.prompt_tokens);
  const completion = count(u.completion_tokens);
  const thoughtsTokens = Math.min(count(details.reasoning_tokens), completion);
  const parsed: AskAiUsage = {
    promptTokens,
    outputTokens: completion - thoughtsTokens,
    thoughtsTokens,
    totalTokens: count(u.total_tokens) || promptTokens + completion,
  };
  if (typeof u.cost === 'number' && Number.isFinite(u.cost)) parsed.costUsd = u.cost;
  return parsed;
}

/**
 * Removes reasoning that some open-weight models put inline as <think>…</think>. An unclosed
 * <think> (output cut off mid-reasoning) leaves no answer.
 */
export function stripThinkBlocks(text: string): string {
  const closed = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const open = closed.search(/<think>/i);
  return (open === -1 ? closed : closed.slice(0, open)).trim();
}

/** The provider's model id behind an app model id (the GLM slot points at GLM_MODEL_ID). */
export function resolvedModelId(model: AskAiModel): string {
  return getAskAiModelConfig(model).provider === 'glm' ? process.env.GLM_MODEL_ID || model : model;
}

export interface AskAiCallOptions {
  tools?: AskAiFunctionDeclaration[];
  temperature?: number;
  maxOutputTokens?: number;
  /** Ask the provider for a bare JSON object (no prose, no code fences). Callers still validate. */
  json?: boolean;
}

const DEFAULT_TEMPERATURE = 0.2;
const DEFAULT_MAX_OUTPUT_TOKENS = 900;
/** Per-call timeout so one slow model call cannot use up the serverless function's whole budget. */
const DEFAULT_MODEL_TIMEOUT_MS = 25_000;

function modelTimeoutSignal() {
  return AbortSignal.timeout(Number(process.env.ASK_AI_TIMEOUT_MS) || DEFAULT_MODEL_TIMEOUT_MS);
}

function normalizeFunctionArgs(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeJsonSchema(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(normalizeJsonSchema);
  }

  if (!value || typeof value !== 'object') {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      if (key === 'type') {
        if (typeof entry === 'string') {
          return [key, entry.toLowerCase()];
        }

        if (Array.isArray(entry)) {
          return [
            key,
            entry.map((typeValue) =>
              typeof typeValue === 'string' ? typeValue.toLowerCase() : typeValue
            ),
          ];
        }
      }

      return [key, normalizeJsonSchema(entry)];
    })
  );
}

async function callGemini(
  contents: AskAiContent[],
  model: AskAiModel,
  options: AskAiCallOptions
): Promise<AskAiModelResponse> {
  const tools = options.tools ?? [];
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error('Missing GEMINI_API_KEY on the server');
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        generationConfig: {
          temperature: options.temperature ?? DEFAULT_TEMPERATURE,
          topP: 0.9,
          maxOutputTokens: options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
          ...(options.json ? { responseMimeType: 'application/json' } : {}),
        },
        contents,
        ...(tools.length > 0 ? { tools: [{ functionDeclarations: tools }] } : {}),
      }),
      cache: 'no-store',
      signal: modelTimeoutSignal(),
    }
  );

  const payload = await response.json().catch(() => null) as
    | {
        candidates?: Array<{
          content?: {
            parts?: AskAiContentPart[];
          };
        }>;
        usageMetadata?: unknown;
        modelVersion?: string;
        error?: { message?: string };
      }
    | null;

  if (!response.ok) {
    throw new AskAiHttpError(payload?.error?.message || 'Gemini request failed', response.status);
  }

  const answer = payload?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || '')
    .join('')
    .trim();
  const content = payload?.candidates?.[0]?.content
    ? ({
        role: 'model',
        parts: payload.candidates[0].content.parts || [],
      } satisfies AskAiContent)
    : undefined;
  const functionCall = payload?.candidates?.[0]?.content?.parts?.find((part) => part.functionCall)?.functionCall;

  if (!answer && !functionCall) {
    throw new Error('Gemini returned an empty response');
  }

  return { text: answer || '', functionCall, content, usage: parseGeminiUsage(payload?.usageMetadata), servedModel: payload?.modelVersion };
}

interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

type OpenAiMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: OpenAiToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

/** Converts the provider-neutral (Gemini-shaped) history into OpenAI-compatible chat messages. */
export function convertToOpenAiMessages(contents: AskAiContent[]): OpenAiMessage[] {
  const messages: OpenAiMessage[] = [];

  for (const content of contents) {
    const text = content.parts.map((part) => part.text || '').join('');

    if (content.role === 'model') {
      const toolCalls = content.parts
        .filter((part) => part.functionCall)
        .map((part): OpenAiToolCall => ({
          id: part.functionCall!.id || part.functionCall!.name,
          type: 'function',
          function: {
            name: part.functionCall!.name,
            arguments: JSON.stringify(normalizeFunctionArgs(part.functionCall!.args)),
          },
        }));
      messages.push({
        role: 'assistant',
        content: text || null,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });
      continue;
    }

    for (const part of content.parts) {
      if (part.functionResponse) {
        messages.push({
          role: 'tool',
          tool_call_id: part.functionResponse.id || part.functionResponse.name,
          content: part.functionResponse.response.result,
        });
      }
    }
    if (text) {
      messages.push({ role: 'user', content: text });
    }
  }

  return messages;
}

function parseToolArguments(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string') return normalizeFunctionArgs(raw);
  try {
    return normalizeFunctionArgs(JSON.parse(raw));
  } catch {
    return {};
  }
}

/**
 * GLM (open-weight) through an OpenAI-compatible chat-completions endpoint.
 * Configure GLM_API_KEY, GLM_MODEL_ID, and optionally GLM_BASE_URL. Any OpenAI-compatible host
 * works (Z.ai, Featherless, ...). Set GLM_JSON_MODE=off for a host that rejects
 * `response_format`; callers already parse JSON out of plain text.
 */
async function callGlm(
  contents: AskAiContent[],
  options: AskAiCallOptions
): Promise<AskAiModelResponse> {
  const apiKey = process.env.GLM_API_KEY;
  const modelId = process.env.GLM_MODEL_ID;
  const baseUrl = (process.env.GLM_BASE_URL || 'https://api.z.ai/api/paas/v4').replace(/\/+$/, '');

  if (!apiKey || !modelId) {
    throw new Error('Missing GLM_API_KEY or GLM_MODEL_ID on the server');
  }

  const tools = options.tools ?? [];
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    signal: modelTimeoutSignal(),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: modelId,
      messages: convertToOpenAiMessages(contents),
      temperature: options.temperature ?? DEFAULT_TEMPERATURE,
      top_p: 0.9,
      max_tokens: options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      ...(options.json && process.env.GLM_JSON_MODE !== 'off' ? { response_format: { type: 'json_object' } } : {}),
      ...(tools.length > 0
        ? {
            tools: tools.map((tool) => ({
              type: 'function',
              function: {
                name: tool.name,
                description: tool.description,
                parameters: normalizeJsonSchema(tool.parameters),
              },
            })),
          }
        : {}),
    }),
    cache: 'no-store',
  });

  const payload = (await response.json().catch(() => null)) as
    | {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: unknown } }>;
          };
        }>;
        usage?: unknown;
        model?: string;
        error?: { message?: string };
      }
    | null;

  if (!response.ok) {
    throw new AskAiHttpError(payload?.error?.message || `GLM request failed (${response.status})`, response.status);
  }

  const message = payload?.choices?.[0]?.message;
  const answer = stripThinkBlocks(message?.content || '');
  const toolCall = message?.tool_calls?.find((call) => call.function?.name);
  const functionCall = toolCall?.function?.name
    ? {
        id: toolCall.id,
        name: toolCall.function.name,
        args: parseToolArguments(toolCall.function.arguments),
      }
    : undefined;

  if (!answer && !functionCall) {
    throw new Error('GLM returned an empty response');
  }

  const parts: AskAiContentPart[] = [];
  if (answer) parts.push({ text: answer });
  if (functionCall) parts.push({ functionCall });

  return { text: answer, functionCall, content: { role: 'model', parts }, usage: parseOpenAiUsage(payload?.usage), servedModel: payload?.model };
}

export async function callAskAiModel(
  contents: AskAiContent[],
  model: AskAiModel,
  options: AskAiCallOptions = {}
): Promise<AskAiModelResponse> {
  const provider = getAskAiModelConfig(model).provider;

  if (provider === 'glm') {
    return callGlm(contents, options);
  }

  return callGemini(contents, model, options);
}
