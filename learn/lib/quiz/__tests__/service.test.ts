import { describe, expect, it } from 'vitest';
import { answerQuestion, getAvailability, getNextQuestion, parseAnswerRequest } from '@/lib/quiz/service';
import { MINI_SPEC } from '@/lib/tutor/__tests__/fixtures';
import { item, memoryQuizStore, memoryTutorStore } from '@/lib/quiz/__tests__/helpers';
import type { QuizStore } from '@/lib/quiz/store';

const USER = 'u1';
const CLASS = 'c1';
const GRAPH = { id: 'g1', spec: MINI_SPEC };

const bank = () => [
  item('d1', 'derivatives'),
  item('d2', 'derivatives', { correctIndex: 2 }),
  item('b1', 'backprop', { misconceptionIds: [null, 'backprop.M1', null, null] }),
];

describe('getAvailability', () => {
  it('counts approved items per concept', async () => {
    const { store } = memoryQuizStore(bank());
    expect(await getAvailability(store, CLASS)).toEqual({ counts: { derivatives: 2, backprop: 1 } });
  });
});

describe('getNextQuestion', () => {
  it('rejects a missing or malformed session id', async () => {
    const result = await getNextQuestion(memoryQuizStore(bank()).store, memoryTutorStore(GRAPH).store, {
      userId: USER, classId: CLASS, sessionId: 'bad id!',
    });
    expect(result).toMatchObject({ ok: false, status: 400 });
  });

  it('404s without a graph or for an unknown focus concept', async () => {
    const quiz = memoryQuizStore(bank()).store;
    expect(await getNextQuestion(quiz, memoryTutorStore(null).store, { userId: USER, classId: CLASS, sessionId: 's1' })).toMatchObject({ status: 404 });
    expect(
      await getNextQuestion(quiz, memoryTutorStore(GRAPH).store, { userId: USER, classId: CLASS, sessionId: 's1', conceptId: 'nope' })
    ).toMatchObject({ status: 404 });
  });

  it('returns a question without answer fields', async () => {
    const result = await getNextQuestion(memoryQuizStore(bank()).store, memoryTutorStore(GRAPH).store, {
      userId: USER, classId: CLASS, sessionId: 's1', random: () => 0,
    });
    expect(result.ok && result.item).toEqual({ id: 'd1', conceptId: 'derivatives', stem: 'Question d1?', options: ['A', 'B', 'C', 'D'] });
  });
});

describe('parseAnswerRequest', () => {
  it('validates the body', () => {
    expect(parseAnswerRequest(null).ok).toBe(false);
    expect(parseAnswerRequest({ itemId: 'x', chosenIndex: -1, sessionId: 's' }).ok).toBe(false);
    expect(parseAnswerRequest({ itemId: 'x', chosenIndex: 1.5, sessionId: 's' }).ok).toBe(false);
    expect(parseAnswerRequest({ itemId: 'x', chosenIndex: 1, sessionId: '' }).ok).toBe(false);
    expect(parseAnswerRequest({ itemId: 'x', chosenIndex: 1, sessionId: 's-1' })).toEqual({
      ok: true, request: { itemId: 'x', chosenIndex: 1, sessionId: 's-1' },
    });
  });
});

describe('answerQuestion', () => {
  it('grades, updates mastery through the shared learner model, logs a quiz event and the attempt', async () => {
    const quiz = memoryQuizStore(bank());
    const tutor = memoryTutorStore(GRAPH);
    const result = await answerQuestion(quiz.store, tutor.store, { userId: USER, classId: CLASS, itemId: 'd1', chosenIndex: 0, sessionId: 's1' });

    expect(result).toMatchObject({ ok: true, conceptId: 'derivatives', correct: true, correctIndex: 0, explanation: 'Because.' });
    if (!result.ok) throw new Error('expected ok');
    expect(result.masteryAfter).toBeGreaterThan(result.masteryBefore);
    expect(result.mastery.derivatives.status).toBe('learning');
    expect(tutor.current()!.state.concepts.derivatives.observations).toBe(1);
    expect(tutor.events).toHaveLength(1);
    expect(tutor.events[0]).toMatchObject({ source: 'quiz', graphId: 'g1', decision: { type: 'quiz_answer', sessionId: 's1' } });
    expect(quiz.attempts).toHaveLength(1);
    expect(quiz.attempts[0]).toMatchObject({ itemId: 'd1', sessionId: 's1', graphId: 'g1', correct: true, misconceptionId: null });
  });

  it('keeps the tutor context (chat history, pending probe) untouched', async () => {
    const tutor = memoryTutorStore(GRAPH);
    const quiz = memoryQuizStore(bank());
    await answerQuestion(quiz.store, tutor.store, { userId: USER, classId: CLASS, itemId: 'd1', chosenIndex: 0, sessionId: 's1' });
    const probe = { conceptId: 'backprop', misconceptionId: 'backprop.M1', question: 'Which way?' };
    const row = tutor.current()!;
    row.tutorContext = { history: [{ role: 'student', content: 'hi' }], summary: 'S', pendingProbe: probe } as typeof row.tutorContext;
    await answerQuestion(quiz.store, tutor.store, { userId: USER, classId: CLASS, itemId: 'd2', chosenIndex: 2, sessionId: 's1' });
    expect(tutor.current()!.tutorContext).toMatchObject({ summary: 'S', pendingProbe: probe });
    expect(tutor.current()!.tutorContext.history).toHaveLength(1);
  });

  it('reports newly mastered and newly ready concepts', async () => {
    const quiz = memoryQuizStore([item('d1', 'derivatives'), item('d2', 'derivatives'), item('d3', 'derivatives')]);
    const tutor = memoryTutorStore(GRAPH);
    const answer = (itemId: string) =>
      answerQuestion(quiz.store, tutor.store, { userId: USER, classId: CLASS, itemId, chosenIndex: 0, sessionId: 's1' });
    const first = await answer('d1');
    expect(first.ok && first.newlyMastered).toEqual([]);
    const second = await answer('d2');
    expect(second.ok && second.newlyMastered).toEqual(['derivatives']);
    expect(second.ok && [...second.newlyReady].sort()).toEqual(['chain_rule', 'gradient_descent']);
  });

  it('returns the chosen option, per-option feedback and the chosen misconception', async () => {
    const feedback = ['Right: it runs backward.', 'Tempting, but gradients start at the loss.', null, null];
    const quiz = memoryQuizStore([item('b1', 'backprop', { misconceptionIds: [null, 'backprop.M1', null, null], feedback })]);
    const tutor = memoryTutorStore(GRAPH);
    const wrong = await answerQuestion(quiz.store, tutor.store, { userId: USER, classId: CLASS, itemId: 'b1', chosenIndex: 1, sessionId: 's1' });
    expect(wrong).toMatchObject({ ok: true, chosenIndex: 1, optionFeedback: feedback, chosenMisconceptionId: 'backprop.M1' });

    const right = await answerQuestion(quiz.store, tutor.store, { userId: USER, classId: CLASS, itemId: 'b1', chosenIndex: 0, sessionId: 's2' });
    expect(right).toMatchObject({ ok: true, correct: true, chosenIndex: 0, chosenMisconceptionId: null });
  });

  it('records the misconception of the chosen distractor', async () => {
    const quiz = memoryQuizStore(bank());
    const tutor = memoryTutorStore(GRAPH);
    const result = await answerQuestion(quiz.store, tutor.store, { userId: USER, classId: CLASS, itemId: 'b1', chosenIndex: 1, sessionId: 's1' });
    expect(result).toMatchObject({ ok: true, correct: false });
    expect(quiz.attempts[0].misconceptionId).toBe('backprop.M1');
    expect(tutor.current()!.state.concepts.backprop.misconceptions['backprop.M1'].confidence).toBeCloseTo(0.5);
  });

  it('refuses a second answer to the same item in one session', async () => {
    const quiz = memoryQuizStore(bank());
    const tutor = memoryTutorStore(GRAPH);
    const args = { userId: USER, classId: CLASS, itemId: 'd1', chosenIndex: 0, sessionId: 's1' };
    await answerQuestion(quiz.store, tutor.store, args);
    expect(await answerQuestion(quiz.store, tutor.store, args)).toMatchObject({ ok: false, status: 409 });
    expect(tutor.current()!.state.concepts.derivatives.observations).toBe(1);
  });

  it('maps refusals from the grader', async () => {
    const quiz = memoryQuizStore(bank());
    const tutor = memoryTutorStore(GRAPH);
    expect(await answerQuestion(quiz.store, tutor.store, { userId: USER, classId: CLASS, itemId: 'nope', chosenIndex: 0, sessionId: 's1' })).toMatchObject({ status: 404 });
    expect(await answerQuestion(quiz.store, tutor.store, { userId: USER, classId: CLASS, itemId: 'd1', chosenIndex: 9, sessionId: 's1' })).toMatchObject({ status: 400 });
    expect(tutor.current()).toBeNull();
  });

  it('refuses an item that is not an approved question of this class', async () => {
    const quiz = memoryQuizStore(bank());
    const otherClass: QuizStore = { ...quiz.store, listApprovedItems: async () => [] };
    const tutor = memoryTutorStore(GRAPH);
    expect(await answerQuestion(otherClass, tutor.store, { userId: USER, classId: CLASS, itemId: 'd1', chosenIndex: 0, sessionId: 's1' })).toMatchObject({ ok: false, status: 404 });
    expect(tutor.current()).toBeNull();
  });

  it('409s for an item whose concept left the graph, without saving anything', async () => {
    const quiz = memoryQuizStore([item('z1', 'removed_concept')]);
    const tutor = memoryTutorStore(GRAPH);
    expect(await answerQuestion(quiz.store, tutor.store, { userId: USER, classId: CLASS, itemId: 'z1', chosenIndex: 0, sessionId: 's1' })).toMatchObject({ status: 409 });
    expect(tutor.current()).toBeNull();
  });

  it('409s on a learner-state conflict', async () => {
    const quiz = memoryQuizStore(bank());
    const tutor = memoryTutorStore(GRAPH);
    const store = { ...tutor.store, saveLearnerState: async () => 'conflict' as const };
    expect(await answerQuestion(quiz.store, store, { userId: USER, classId: CLASS, itemId: 'd1', chosenIndex: 0, sessionId: 's1' })).toMatchObject({ status: 409 });
    expect(quiz.attempts).toHaveLength(0);
  });

  it('a failed attempt insert is a warning, not an error (mastery is already saved)', async () => {
    const quiz = memoryQuizStore(bank());
    const failing: QuizStore = { ...quiz.store, insertAttempt: async () => { throw new Error('rls'); } };
    const tutor = memoryTutorStore(GRAPH);
    const result = await answerQuestion(failing, tutor.store, { userId: USER, classId: CLASS, itemId: 'd1', chosenIndex: 0, sessionId: 's1' });
    expect(result.ok && result.warnings).toEqual(['Attempt log write failed: rls']);
    expect(tutor.current()!.state.concepts.derivatives.observations).toBe(1);
  });
});
