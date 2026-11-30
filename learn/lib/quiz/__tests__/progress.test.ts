import { describe, expect, it } from 'vitest';
import { progressDelta, readyToLearn } from '@/lib/quiz/progress';
import { applyTurn, createInitialState } from '@/lib/tutor/learner-state';
import { miniGraph } from '@/lib/tutor/__tests__/fixtures';

const graph = miniGraph();

describe('progress', () => {
  it('roots are ready to learn for a new student', () => {
    expect(readyToLearn(graph, createInitialState(graph)).sort()).toEqual(['derivatives', 'matrix_multiplication']);
  });

  it('mastering a concept reports it and the dependents it unlocks', () => {
    const before = createInitialState(graph);
    let after = before;
    for (let i = 0; i < 3; i += 1) after = applyTurn(after, graph, [{ conceptId: 'derivatives', correct: true, confidence: 1 }]);
    const delta = progressDelta(graph, before, after);
    expect(delta.newlyMastered).toEqual(['derivatives']);
    expect(delta.newlyReady.sort()).toEqual(['chain_rule', 'gradient_descent']);
  });

  it('reports nothing when nothing crossed a threshold', () => {
    const before = createInitialState(graph);
    const after = applyTurn(before, graph, [{ conceptId: 'derivatives', correct: false, confidence: 1 }]);
    expect(progressDelta(graph, before, after)).toEqual({ newlyMastered: [], newlyReady: [] });
  });
});
