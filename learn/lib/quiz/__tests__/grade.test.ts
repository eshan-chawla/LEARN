import { describe, expect, it } from 'vitest';
import { gradeToObservations, QUIZ_MISCONCEPTION_CONFIDENCE, type QuizCheck } from '@/lib/quiz/grade';
import { applyTurn, createInitialState } from '@/lib/tutor/learner-state';
import { MINI_SPEC, miniGraph } from '@/lib/tutor/__tests__/fixtures';

const base: QuizCheck = {
  conceptId: 'backprop',
  correct: true,
  correctIndex: 0,
  explanation: '',
  sources: [],
  chosenMisconceptionId: null,
  testedMisconceptionIds: [],
  optionFeedback: [],
};

describe('gradeToObservations', () => {
  const graph = miniGraph();
  const fresh = createInitialState(graph);

  it('turns a correct answer into one full-confidence graded observation', () => {
    expect(gradeToObservations(base, graph, fresh)).toEqual([{ conceptId: 'backprop', correct: true, confidence: 1 }]);
  });

  it('a plain wrong answer is graded evidence only', () => {
    expect(gradeToObservations({ ...base, correct: false }, graph, fresh)).toEqual([
      { conceptId: 'backprop', correct: false, confidence: 1 },
    ]);
  });

  it('a wrong option tagged with a misconception adds separate ungraded misconception evidence', () => {
    const observations = gradeToObservations({ ...base, correct: false, chosenMisconceptionId: 'backprop.M1' }, graph, fresh);
    expect(observations).toEqual([
      { conceptId: 'backprop', correct: false, confidence: 1 },
      { conceptId: 'backprop', correct: null, misconceptionId: 'backprop.M1', confidence: QUIZ_MISCONCEPTION_CONFIDENCE },
    ]);
    const once = applyTurn(fresh, graph, observations);
    expect(once.concepts.backprop.observations).toBe(1); // mastery updated once, not twice
    expect(once.concepts.backprop.misconceptions['backprop.M1'].confidence).toBeCloseTo(0.5);
    const twice = applyTurn(once, graph, observations);
    expect(twice.concepts.backprop.misconceptions['backprop.M1'].confidence).toBeCloseTo(0.75); // now active (≥ 0.6)
  });

  it('a correct answer to an item testing a held misconception passes its probe and weakens it', () => {
    const holding = applyTurn(fresh, graph, [
      { conceptId: 'backprop', correct: null, misconceptionId: 'backprop.M1', confidence: 0.8 },
    ]);
    const observations = gradeToObservations({ ...base, testedMisconceptionIds: ['backprop.M1'] }, graph, holding);
    expect(observations).toEqual([{ conceptId: 'backprop', correct: true, confidence: 1, probeOfMisconceptionId: 'backprop.M1' }]);
    expect(applyTurn(holding, graph, observations).concepts.backprop.misconceptions['backprop.M1'].confidence).toBe(0);
  });

  it('does not attach a probe for a misconception the student does not hold', () => {
    expect(gradeToObservations({ ...base, testedMisconceptionIds: ['backprop.M1'] }, graph, fresh)[0]).not.toHaveProperty(
      'probeOfMisconceptionId'
    );
  });

  it('ignores misconception ids that are no longer in the graph', () => {
    expect(gradeToObservations({ ...base, correct: false, chosenMisconceptionId: 'gone.M1' }, graph, fresh)).toHaveLength(1);
    expect(MINI_SPEC.concepts.some((c) => c.id === 'gone')).toBe(false);
  });
});
