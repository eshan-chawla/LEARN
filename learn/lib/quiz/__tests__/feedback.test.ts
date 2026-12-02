import { describe, expect, it } from 'vitest';
import { buildAnswerFeedback, type AnswerFeedbackInput } from '@/lib/quiz/feedback';

const base: AnswerFeedbackInput = {
  correct: false,
  chosenIndex: 1,
  correctIndex: 0,
  options: ['Backward from the loss', 'Forward from the input', 'Both ways', 'Nowhere'],
  optionFeedback: [],
  explanation: 'The chain rule is applied from the loss back to the inputs.',
  misconception: null,
};

describe('buildAnswerFeedback', () => {
  it('explains a wrong choice with its own feedback first', () => {
    const view = buildAnswerFeedback({ ...base, optionFeedback: [null, 'Forward is the forward pass, not the gradients.', null, null] });
    expect(view.headline).toBe('Not quite.');
    expect(view.whyChosen).toBe('Forward is the forward pass, not the gradients.');
    expect(view.whyCorrect).toBe(base.explanation);
    expect(view.correctText).toBe('Backward from the loss');
  });

  it('falls back to the tagged misconception, then to the right answer', () => {
    const misconception = { id: 'backprop.M1', description: 'Gradients flow forward from the input to the loss' };
    expect(buildAnswerFeedback({ ...base, misconception }).whyChosen).toBe(
      'This answer reflects a common misconception: the idea that gradients flow forward from the input to the loss.'
    );
    expect(buildAnswerFeedback(base).whyChosen).toBe('“Forward from the input” isn’t right here: the correct answer is “Backward from the loss”.');
  });

  it('always has an explanation for a wrong answer, even when the question has none', () => {
    const view = buildAnswerFeedback({ ...base, explanation: '' });
    expect(view.whyChosen).toBeTruthy();
    expect(view.whyCorrect).toBeNull();
  });

  it('for a right answer prefers the correct option feedback and hides the misconception', () => {
    const view = buildAnswerFeedback({
      ...base,
      correct: true,
      chosenIndex: 0,
      optionFeedback: ['Yes: gradients start at the loss.'],
      misconception: { id: 'm', description: 'x' },
    });
    expect(view).toMatchObject({ headline: 'Correct.', whyChosen: null, whyCorrect: 'Yes: gradients start at the loss.', misconception: null });
  });

  it('lists every option for review', () => {
    const view = buildAnswerFeedback({ ...base, optionFeedback: ['a', 'b'] });
    expect(view.review.map((o) => [o.correct, o.chosen, o.feedback])).toEqual([
      [true, false, 'a'],
      [false, true, 'b'],
      [false, false, null],
      [false, false, null],
    ]);
  });
});
