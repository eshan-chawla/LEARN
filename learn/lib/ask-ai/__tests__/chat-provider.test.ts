import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AskAiHttpError,
  callAskAiModel,
  convertToOpenAiMessages,
  parseGeminiUsage,
  parseOpenAiUsage,
  resolvedModelId,
  stripThinkBlocks,
  type AskAiContent,
} from '@/lib/ask-ai/chat-provider';

describe('convertToOpenAiMessages', () => {
  it('maps a tool-call round trip to OpenAI-compatible messages', () => {
    const contents: AskAiContent[] = [
      { role: 'user', parts: [{ text: 'What is backprop?' }] },
      {
        role: 'model',
        parts: [{ functionCall: { id: 'call_1', name: 'search_class_pdfs', args: { query: 'backpropagation' } } }],
      },
      {
        role: 'user',
        parts: [{ functionResponse: { id: 'call_1', name: 'search_class_pdfs', response: { result: 'Excerpt 1' } } }],
      },
    ];

    expect(convertToOpenAiMessages(contents)).toEqual([
      { role: 'user', content: 'What is backprop?' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'search_class_pdfs', arguments: '{"query":"backpropagation"}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'Excerpt 1' },
    ]);
  });

  it('falls back to the tool name as id when the model gave none (forced tool calls)', () => {
    const messages = convertToOpenAiMessages([
      { role: 'model', parts: [{ functionCall: { name: 'search_class_pdfs', args: {} } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'search_class_pdfs', response: { result: 'none' } } }] },
    ]);
    expect(messages[0]).toMatchObject({ tool_calls: [{ id: 'search_class_pdfs' }] });
    expect(messages[1]).toMatchObject({ role: 'tool', tool_call_id: 'search_class_pdfs' });
  });
});

describe('callAskAiModel with GLM', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.GLM_API_KEY = 'test-key';
    process.env.GLM_MODEL_ID = 'glm-test';
    process.env.GLM_BASE_URL = 'https://glm.example/v4/';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.unstubAllGlobals();
  });

  it('sends JSON mode and tools, and parses a tool call', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [{ id: 'abc', function: { name: 'search_class_pdfs', arguments: '{"query":"chain rule"}' } }],
              },
            },
          ],
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await callAskAiModel([{ role: 'user', parts: [{ text: 'hi' }] }], 'glm-flash', {
      json: true,
      temperature: 0,
      tools: [
        {
          name: 'search_class_pdfs',
          description: 'search',
          parameters: { type: 'OBJECT', properties: { query: { type: 'STRING' } }, required: ['query'] },
        },
      ],
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://glm.example/v4/chat/completions');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('glm-test');
    expect(body.temperature).toBe(0);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.tools[0].function.parameters.type).toBe('object');
    expect(body.tools[0].function.parameters.properties.query.type).toBe('string');
    expect(init.headers.Authorization).toBe('Bearer test-key');
    expect(init.signal).toBeInstanceOf(AbortSignal);

    expect(result.functionCall).toEqual({ id: 'abc', name: 'search_class_pdfs', args: { query: 'chain rule' } });
  });

  it('fails clearly when GLM is not configured', async () => {
    delete process.env.GLM_MODEL_ID;
    await expect(callAskAiModel([{ role: 'user', parts: [{ text: 'hi' }] }], 'glm-flash')).rejects.toThrow(
      /GLM_API_KEY or GLM_MODEL_ID/
    );
  });

  it('surfaces provider errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'quota exceeded' } }), { status: 429 }))
    );
    await expect(callAskAiModel([{ role: 'user', parts: [{ text: 'hi' }] }], 'glm-flash')).rejects.toThrow(
      'quota exceeded'
    );
  });
});

describe('token usage', () => {
  it('parses Gemini usageMetadata, keeping thinking tokens apart', () => {
    expect(parseGeminiUsage({ promptTokenCount: 1200, candidatesTokenCount: 300, thoughtsTokenCount: 500, totalTokenCount: 2000 })).toEqual({
      promptTokens: 1200, outputTokens: 300, thoughtsTokens: 500, totalTokens: 2000,
    });
    expect(parseGeminiUsage({ promptTokenCount: 10, candidatesTokenCount: 5 })).toEqual({ promptTokens: 10, outputTokens: 5, thoughtsTokens: 0, totalTokens: 15 });
    expect(parseGeminiUsage(undefined)).toBeUndefined();
  });

  it('parses OpenAI-style usage, splitting reasoning tokens and keeping a provider cost', () => {
    expect(parseOpenAiUsage({
      prompt_tokens: 900, completion_tokens: 400, total_tokens: 1300,
      completion_tokens_details: { reasoning_tokens: 150 }, cost: 0.00042,
    })).toEqual({ promptTokens: 900, outputTokens: 250, thoughtsTokens: 150, totalTokens: 1300, costUsd: 0.00042 });
    expect(parseOpenAiUsage({ prompt_tokens: 10, completion_tokens: 4 })).toEqual({ promptTokens: 10, outputTokens: 4, thoughtsTokens: 0, totalTokens: 14 });
    expect(parseOpenAiUsage(null)).toBeUndefined();
  });

  it('returns Gemini usage from callAskAiModel', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
      usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 7, thoughtsTokenCount: 20, totalTokenCount: 77 },
      modelVersion: 'gemini-3.5-flash-lite',
    }), { status: 200 })));
    const result = await callAskAiModel([{ role: 'user', parts: [{ text: 'hi' }] }], 'gemini-2.5-flash', { json: true });
    expect(result.usage).toEqual({ promptTokens: 50, outputTokens: 7, thoughtsTokens: 20, totalTokens: 77 });
    // A deprecated id answered by its replacement model.
    expect(result.servedModel).toBe('gemini-3.5-flash-lite');
    vi.unstubAllGlobals();
  });

  it('throws AskAiHttpError with the status for Gemini errors', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'The model is overloaded.' } }), { status: 503 })));
    const call = callAskAiModel([{ role: 'user', parts: [{ text: 'hi' }] }], 'gemini-2.5-flash');
    await expect(call).rejects.toBeInstanceOf(AskAiHttpError);
    await expect(call).rejects.toMatchObject({ status: 503, message: 'The model is overloaded.' });
    vi.unstubAllGlobals();
  });
});

describe('stripThinkBlocks', () => {
  it('removes inline reasoning and keeps the answer', () => {
    expect(stripThinkBlocks('<think>The user wants JSON.</think>\n{"reply":"hi"}')).toBe('{"reply":"hi"}');
    expect(stripThinkBlocks('{"reply":"hi"}')).toBe('{"reply":"hi"}');
  });

  it('leaves nothing when the output was cut off inside the reasoning', () => {
    expect(stripThinkBlocks('<think>Let me work through this')).toBe('');
  });
});

describe('OpenAI-compatible hosts (Featherless etc.)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.GLM_API_KEY = 'test-key';
    process.env.GLM_MODEL_ID = 'org/open-model-70b-instruct';
    process.env.GLM_BASE_URL = 'https://api.featherless.example/v1';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.unstubAllGlobals();
  });

  function okResponse(body: unknown) {
    return vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
  }

  it('returns usage with the provider cost and strips think blocks', async () => {
    vi.stubGlobal('fetch', okResponse({
      choices: [{ message: { content: '<think>plan</think>{"reply":"ok"}' } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, cost: 0.0001 },
      model: 'org/open-model-70b-instruct',
    }));
    const result = await callAskAiModel([{ role: 'user', parts: [{ text: 'hi' }] }], 'glm-flash', { json: true });
    expect(result.text).toBe('{"reply":"ok"}');
    expect(result.servedModel).toBe('org/open-model-70b-instruct');
    expect(result.usage).toEqual({ promptTokens: 100, outputTokens: 20, thoughtsTokens: 0, totalTokens: 120, costUsd: 0.0001 });
  });

  it('drops response_format when GLM_JSON_MODE=off', async () => {
    process.env.GLM_JSON_MODE = 'off';
    const fetchMock = okResponse({ choices: [{ message: { content: '{"reply":"ok"}' } }] });
    vi.stubGlobal('fetch', fetchMock);
    await callAskAiModel([{ role: 'user', parts: [{ text: 'hi' }] }], 'glm-flash', { json: true });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).response_format).toBeUndefined();
  });

  it('carries the HTTP status on errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'concurrency limit' } }), { status: 429 })));
    await expect(callAskAiModel([{ role: 'user', parts: [{ text: 'hi' }] }], 'glm-flash')).rejects.toMatchObject({ status: 429 });
  });

  it('resolves the GLM slot to the configured model id', () => {
    expect(resolvedModelId('glm-flash')).toBe('org/open-model-70b-instruct');
    expect(resolvedModelId('gemini-2.5-pro')).toBe('gemini-2.5-pro');
  });
});
