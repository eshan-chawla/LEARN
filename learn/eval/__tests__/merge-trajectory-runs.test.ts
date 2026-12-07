import { describe, expect, it } from 'vitest';
import { mergeFlags } from '@/eval/merge-trajectory-runs';

const part = (runId: string, memory: string[], extra: Record<string, unknown> = {}) => ({
  runId,
  criticWired: false,
  flags: { memory, rag: 'none', critic: false, sim: 'scripted', seed: 1, model: 'gemini-2.5-flash-lite', ...extra },
});

describe('mergeFlags', () => {
  it('joins the memory conditions and keeps the shared flags', () => {
    expect(mergeFlags([part('a', ['none']), part('b', ['structured'])])).toEqual({
      memory: ['none', 'structured'], rag: 'none', critic: false, sim: 'scripted', seed: 1, model: 'gemini-2.5-flash-lite',
    });
  });

  it('refuses parts run with other flags', () => {
    expect(() => mergeFlags([part('a', ['none']), part('b', ['raw'], { rag: 'hybrid' })])).toThrow(/different flags/);
  });

  it('refuses a memory condition that appears twice', () => {
    expect(() => mergeFlags([part('a', ['none']), part('b', ['none'])])).toThrow(/more than one part/);
  });
});
