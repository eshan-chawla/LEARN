import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RetrievalHit } from '@/lib/retrieval/types';
import { DEFAULT_ASK_AI_MODEL } from '@/lib/ask-ai/models';
import type { CriticVerdict } from '@/lib/tutor/critic-types';
import { miniGraph } from '@/lib/tutor/__tests__/fixtures';

// Only the network edges are mocked: the model call and the Modal retrieval webhook.
const calls: Array<{ prompt: string; json: boolean }> = [];
let criticReply = '';

vi.mock('@/lib/ask-ai/chat-provider', () => ({
  callAskAiModel: vi.fn(async (contents: Array<{ parts: Array<{ text: string }> }>, _model: unknown, options: { json?: boolean }) => {
    const prompt = contents[0].parts[0].text;
    calls.push({ prompt, json: Boolean(options.json) });
    if (prompt.includes('grounding and academic-integrity checker')) return { text: criticReply };
    return { text: JSON.stringify({ reply: 'Backprop applies the chain rule [1]. It was invented in 2015 [1].', action: { type: 'answer', concept_id: 'backprop' } }) };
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

const { createTutorDeps, makeModelCritic } = await import('@/lib/tutor/app-deps');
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
