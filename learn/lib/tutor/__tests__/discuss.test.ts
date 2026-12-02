import { describe, expect, it } from 'vitest';
import { MAX_MESSAGE_CHARS } from '@/lib/tutor/api';
import { learnConceptPrompt, MAX_PROMPT_CHARS, misconceptionDiscussionPrompt, quizDiscussionPrompt } from '@/lib/tutor/discuss';

describe('discussion prompts', () => {
  it('keeps the same length limit as the tutor API', () => {
    expect(MAX_PROMPT_CHARS).toBe(MAX_MESSAGE_CHARS);
  });

  it('describes a wrong quiz answer with the question, both answers and the suspected misconception', () => {
    const prompt = quizDiscussionPrompt({
      conceptName: 'Backpropagation',
      stem: 'Which way do gradients flow?',
      chosenText: 'Forward from the input',
      correctText: 'Backward from the loss',
      correct: false,
      misconceptionDescription: 'gradients flow forward from the input to the loss.',
    });
    expect(prompt).toContain('"Which way do gradients flow?"');
    expect(prompt).toContain('I chose "Forward from the input"');
    expect(prompt).toContain('the correct answer is "Backward from the loss"');
    expect(prompt).toContain('I might be assuming that gradients flow forward from the input to the loss.');
    expect(prompt).not.toContain('loss..');
  });

  it('asks to go deeper after a right answer', () => {
    const prompt = quizDiscussionPrompt({ conceptName: 'Dropout', stem: 'Q?', chosenText: 'A', correctText: 'A', correct: true });
    expect(prompt).toContain('answered this Dropout question correctly');
    expect(prompt).toContain('harder follow-up');
  });

  it('stays within the message limit for huge inputs', () => {
    const huge = 'x'.repeat(10_000);
    expect(quizDiscussionPrompt({ conceptName: 'C', stem: huge, chosenText: huge, correctText: huge, correct: false, misconceptionDescription: huge }).length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS);
    expect(misconceptionDiscussionPrompt({ conceptName: huge, description: huge }).length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS);
  });

  it('builds misconception and learning prompts', () => {
    expect(misconceptionDiscussionPrompt({ conceptName: 'LSTM', description: 'a forget gate near 1 erases memory' })).toContain(
      'I may think that a forget gate near 1 erases memory.'
    );
    expect(learnConceptPrompt({ conceptName: 'Backpropagation', prerequisiteNames: ['Chain rule', 'Gradient descent'] })).toContain(
      'Start from what it builds on (Chain rule, Gradient descent)'
    );
    expect(learnConceptPrompt({ conceptName: 'Derivatives' })).toContain('Start from the basics');
  });
});
