import { describe, expect, it } from 'vitest';
import { mergeOptionFeedback, needsOptionFeedback, parseOptionFeedback } from '@/lib/quiz-bank/option-feedback';

const options = [
  { text: 'A', misconceptionId: null, feedback: null },
  { text: 'B', misconceptionId: null, feedback: 'Kept.' },
  { text: 'C', misconceptionId: null, feedback: null },
];

describe('needsOptionFeedback', () => {
  it('only looks at wrong options', () => {
    expect(needsOptionFeedback({ options, correctIndex: 0 })).toBe(true);
    const done = options.map((o, i) => (i === 2 ? { ...o, feedback: 'x' } : o));
    expect(needsOptionFeedback({ options: done, correctIndex: 0 })).toBe(false);
  });
});

describe('parseOptionFeedback', () => {
  it('reads a fenced JSON reply aligned with the options', () => {
    const raw = '```json\n{"feedback": ["  one ", "", "three"]}\n```';
    expect(parseOptionFeedback(raw, 3)).toEqual(['one', null, 'three']);
  });

  it('clips long entries and rejects wrong lengths, empty lists and non-JSON', () => {
    const parsed = parseOptionFeedback(JSON.stringify({ feedback: ['x'.repeat(900), 'y', 'z'] }), 3)!;
    expect(parsed[0]!.length).toBe(600);
    expect(parsed[0]!.endsWith('…')).toBe(true);
    expect(parseOptionFeedback(JSON.stringify({ feedback: ['a', 'b'] }), 3)).toBeNull();
    expect(parseOptionFeedback(JSON.stringify({ feedback: ['', ' ', ''] }), 3)).toBeNull();
    expect(parseOptionFeedback('sorry', 3)).toBeNull();
  });
});

describe('mergeOptionFeedback', () => {
  it('fills gaps without overwriting existing feedback', () => {
    expect(mergeOptionFeedback(options, ['new A', 'new B', null]).map((o) => o.feedback)).toEqual(['new A', 'Kept.', null]);
  });
});
