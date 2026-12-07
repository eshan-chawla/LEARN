import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RetrievalHit } from '@/lib/retrieval/types';
import { DEFAULT_ASK_AI_MODEL } from '@/lib/ask-ai/models';
import type { CriticVerdict } from '@/lib/tutor/critic-types';
import { miniGraph } from '@/lib/tutor/__tests__/fixtures';

// Only the network edges are mocked: the model call and the Modal retrieval webhook.
const calls: Array<{ prompt: string; json: boolean }> = [];
let criticReply = '';
/** Errors to throw, in order, before the mock answers normally (for the retry tests). */
const failures: Error[] = [];
const USAGE = { promptTokens: 100, outputTokens: 20, thoughtsTokens: 5, totalTokens: 125 };

vi.mock('@/lib/ask-ai/chat-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ask-ai/chat-provider')>()),
  callAskAiModel: vi.fn(async (contents: Array<{ parts: Array<{ text: string }> }>, _model: unknown, options: { json?: boolean }) => {
    const prompt = contents[0].parts[0].text;
    calls.push({ prompt, json: Boolean(options.json) });
    const failure = failures.shift();
    if (failure) throw failure;
    if (prompt.includes('grounding and academic-integrity checker')) return { text: criticReply, usage: USAGE };
    return { text: JSON.stringify({ reply: 'Backprop applies the chain rule [1]. It was invented in 2015 [1].', action: { type: 'answer', concept_id: 'backprop' } }), usage: USAGE };
  }),
}));

const HIT: RetrievalHit = {
  score: 0.9,
  text: 'Backpropagation applies the chain rule layer by layer.',
  classId: 'class-1',
  contentType: 'pdf',
  sourceId: 'book-1',
  title: 'Lecture 5',
  fileName: 'lec05.pdf',
  storagePath: null,
  pageNumber: 12,
  pageChunkIndex: 0,
  chunkIndex: 3,
  startSeconds: null,
  endSeconds: null,
  transcriptChunkIndex: null,
  transcriptLanguage: null,
  conceptIds: ['backprop'],
};

vi.mock('@/lib/retrieval/modal-client', () => ({
  searchModalRetrieval: vi.fn(async () => ({ hits: [HIT] })),
}));

const { AskAiHttpError } = await import('@/lib/ask-ai/chat-provider');
const { createTutorDeps, isTransientModelError, makeComplete, makeModelCritic } = await import('@/lib/tutor/app-deps');
const { createSession, runTutorTurn } = await import('@/lib/tutor/pipeline');

const REVISE = JSON.stringify({
  claims: [
    { claim: 'Backprop applies the chain rule.', citations: [1], supported: true, reason: 'Stated in [1].' },
    { claim: 'It was invented in 2015.', citations: [1], supported: false, reason: '[1] gives no date.' },
  ],
  integrity_violation: false,
  integrity_reason: null,
  revised_answer: 'Backprop applies the chain rule [1].',
});

beforeEach(() => {
  calls.length = 0;
  failures.length = 0;
  criticReply = REVISE;
});

describe('createTutorDeps critic wiring', () => {
  it('provides a critic by default that calls the model in JSON mode', async () => {
    const deps = createTutorDeps({ model: DEFAULT_ASK_AI_MODEL });
    expect(deps.critique).toBeTypeOf('function');
    const verdict = await deps.critique!({
      question: 'Why multiply gradients?',
      answer: 'Backprop applies the chain rule [1]. It was invented in 2015 [1].',
      excerpts: [{ index: 1, text: HIT.text, sourceId: 'book-1', pageNumber: 12, startSeconds: null }],
    });
    expect(verdict.action).toBe('revise');
    expect(calls).toHaveLength(1);
    expect(calls[0].json).toBe(true);
  });

  it('uses a caller-supplied critic instead of the default', async () => {
    const custom = vi.fn(async (): Promise<CriticVerdict> => ({
      claims: [], supportedFraction: 1, integrityViolation: false, action: 'accept', revisedAnswer: null, warnings: [],
    }));
    const deps = createTutorDeps({ model: DEFAULT_ASK_AI_MODEL, critique: custom });
    expect(deps.critique).toBe(custom);
  });

  it('makeModelCritic fails closed on unusable output instead of throwing', async () => {
    criticReply = 'not json';
    const verdict = await makeModelCritic(DEFAULT_ASK_AI_MODEL)({
      question: 'q', answer: 'a [1]', excerpts: [{ index: 1, text: 't', sourceId: 's', pageNumber: 1, startSeconds: null }],
    });
    expect(verdict.action).toBe('accept');
    expect(Number.isNaN(verdict.supportedFraction)).toBe(true);
  });
});

describe('app path: runTutorTurn with createTutorDeps and critic on', () => {
  const graph = miniGraph();

  it('a revise verdict replaces the reply and shows up in the steps', async () => {
    const result = await runTutorTurn(
      { classId: 'class-1', graph, session: createSession(graph), studentMessage: 'Why do we multiply gradients in backprop?' },
      { rag: 'dense', critic: true, memory: 'none' },
      createTutorDeps({ model: DEFAULT_ASK_AI_MODEL })
    );
    expect(result.critic?.action).toBe('revise');
    expect(result.reply).toBe('Backprop applies the chain rule [1].');
    expect(result.steps.find((s) => s.kind === 'critic')).toMatchObject({ title: 'Critic: revise', detail: '1/2 claims supported', ok: true });
  });

  it('critic off in the config means no critic call even though deps provide one', async () => {
    const result = await runTutorTurn(
      { classId: 'class-1', graph, session: createSession(graph), studentMessage: 'Why do we multiply gradients in backprop?' },
      { rag: 'dense', critic: false, memory: 'none' },
      createTutorDeps({ model: DEFAULT_ASK_AI_MODEL })
    );
    expect(result.critic).toBeNull();
    expect(calls.some((c) => c.prompt.includes('grounding and academic-integrity checker'))).toBe(false);
  });
});

describe('model-call hooks (eval metering and retries)', () => {
  const graph = miniGraph();

  it('reports usage per stage: generate from the pipeline, critic from the Critic', async () => {
    const seen: Array<{ stage: string; total: number | undefined }> = [];
    const deps = createTutorDeps({
      model: DEFAULT_ASK_AI_MODEL,
      hooks: { onUsage: (stage, usage) => seen.push({ stage, total: usage?.totalTokens }) },
    });
    await runTutorTurn(
      { classId: 'class-1', graph, session: createSession(graph), studentMessage: 'Why do we multiply gradients in backprop?' },
      { rag: 'dense', critic: true, memory: 'none' },
      deps
    );
    expect(seen).toEqual([{ stage: 'generate', total: 125 }, { stage: 'critic', total: 125 }]);
  });

  it('tags a caller-named critic stage (the evaluator critic)', async () => {
    const stages: string[] = [];
    await makeModelCritic(DEFAULT_ASK_AI_MODEL, { onUsage: (stage) => stages.push(stage) }, 'evalCritic')({
      question: 'q', answer: 'a [1]', excerpts: [{ index: 1, text: 't', sourceId: 's', pageNumber: 1, startSeconds: null }],
    });
    expect(stages).toEqual(['evalCritic']);
  });

  it('retries a rate limit, then succeeds, and reports each retry', async () => {
    failures.push(new AskAiHttpError('Resource exhausted', 429));
    const retries: number[] = [];
    const complete = makeComplete(DEFAULT_ASK_AI_MODEL, { retries: 2, retryBaseMs: 0, onRetry: (_stage, attempt) => retries.push(attempt) });
    await expect(complete('hello', { json: true, stage: 'judge' })).resolves.toContain('Backprop');
    expect(retries).toEqual([1]);
    expect(calls).toHaveLength(2);
  });

  it('does not retry a bad request, and does not retry at all by default', async () => {
    failures.push(new AskAiHttpError('Invalid argument', 400));
    await expect(makeComplete(DEFAULT_ASK_AI_MODEL, { retries: 3, retryBaseMs: 0 })('x', { json: false })).rejects.toThrow('Invalid argument');
    expect(calls).toHaveLength(1);

    failures.push(new AskAiHttpError('overloaded', 503));
    await expect(makeComplete(DEFAULT_ASK_AI_MODEL)('x', { json: false })).rejects.toThrow('overloaded');
    expect(calls).toHaveLength(2);
  });

  it('gives up after the last retry with the provider error', async () => {
    failures.push(new AskAiHttpError('overloaded', 503), new AskAiHttpError('overloaded', 503), new AskAiHttpError('overloaded', 503));
    await expect(makeComplete(DEFAULT_ASK_AI_MODEL, { retries: 2, retryBaseMs: 0 })('x', { json: false })).rejects.toThrow('overloaded');
    expect(calls).toHaveLength(3);
  });

  it('classifies transient errors', () => {
    expect(isTransientModelError(new AskAiHttpError('x', 429))).toBe(true);
    expect(isTransientModelError(new AskAiHttpError('x', 500))).toBe(true);
    expect(isTransientModelError(new AskAiHttpError('x', 401))).toBe(false);
    expect(isTransientModelError(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }))).toBe(true);
    expect(isTransientModelError(new TypeError('fetch failed'))).toBe(true);
    expect(isTransientModelError(new Error('Missing GEMINI_API_KEY on the server'))).toBe(false);
  });
});
