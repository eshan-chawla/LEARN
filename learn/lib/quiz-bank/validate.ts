import type { ConceptGraphSpec } from '@/lib/tutor/types';
import type { QuizItemContent, QuizItemStatus, QuizOption } from '@/lib/quiz-bank/types';

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 6;
export const MAX_STEM_CHARS = 1000;
export const MAX_OPTION_CHARS = 400;
export const MAX_EXPLANATION_CHARS = 2000;
export const MAX_FEEDBACK_CHARS = 600;
export const QUIZ_ITEM_STATUSES: QuizItemStatus[] = ['pending', 'approved', 'rejected'];

export function isQuizItemStatus(value: unknown): value is QuizItemStatus {
  return typeof value === 'string' && (QUIZ_ITEM_STATUSES as string[]).includes(value);
}

const normalize = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Checks an instructor-written or edited question against the active graph. Returns the cleaned
 * content or every problem found. Mirrors the database CHECKs and the AI job's rules: distinct
 * non-empty options, a correct index in range, misconception tags only on wrong options and only
 * from the item's own concept (they drive misconception evidence in the learner model), and
 * optional per-option feedback of bounded length.
 */
export function validateQuizItemContent(
  input: unknown,
  spec: ConceptGraphSpec
): { ok: true; content: QuizItemContent } | { ok: false; errors: string[] } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['Question must be a JSON object.'] };
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];

  const conceptId = typeof raw.conceptId === 'string' ? raw.conceptId : '';
  const concept = spec.concepts.find((c) => c.id === conceptId);
  if (!concept) errors.push('Choose a concept from the published graph.');
  const misconceptionIds = new Set((concept?.misconceptions ?? []).map((m) => m.id));

  const stem = typeof raw.stem === 'string' ? raw.stem.trim() : '';
  if (!stem) errors.push('The question text is empty.');
  else if (stem.length > MAX_STEM_CHARS) errors.push(`The question text is longer than ${MAX_STEM_CHARS} characters.`);

  const rawOptions = Array.isArray(raw.options) ? raw.options : [];
  if (rawOptions.length < MIN_OPTIONS || rawOptions.length > MAX_OPTIONS) {
    errors.push(`A question needs ${MIN_OPTIONS}–${MAX_OPTIONS} options.`);
  }
  const options: QuizOption[] = rawOptions.map((option, index) => {
    const o = (option && typeof option === 'object' ? option : {}) as Record<string, unknown>;
    const text = typeof o.text === 'string' ? o.text.trim() : '';
    if (!text) errors.push(`Option ${index + 1} is empty.`);
    else if (text.length > MAX_OPTION_CHARS) errors.push(`Option ${index + 1} is longer than ${MAX_OPTION_CHARS} characters.`);
    const tag = typeof o.misconceptionId === 'string' && o.misconceptionId ? o.misconceptionId : null;
    if (tag && !misconceptionIds.has(tag)) errors.push(`Option ${index + 1} is tagged with "${tag}", which is not a misconception of this concept.`);
    const feedback = typeof o.feedback === 'string' && o.feedback.trim() ? o.feedback.trim() : null;
    if (feedback && feedback.length > MAX_FEEDBACK_CHARS) {
      errors.push(`The explanation for option ${index + 1} is longer than ${MAX_FEEDBACK_CHARS} characters.`);
    }
    return { text, misconceptionId: tag, feedback };
  });
  const seen = new Set<string>();
  options.forEach((option, index) => {
    const key = normalize(option.text);
    if (key && seen.has(key)) errors.push(`Option ${index + 1} repeats an earlier option.`);
    seen.add(key);
  });

  const correctIndex = raw.correctIndex;
  if (typeof correctIndex !== 'number' || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
    errors.push('Mark which option is correct.');
  } else if (options[correctIndex]?.misconceptionId) {
    errors.push('The correct option cannot be tagged with a misconception.');
  }

  const explanation = typeof raw.explanation === 'string' ? raw.explanation.trim() : '';
  if (explanation.length > MAX_EXPLANATION_CHARS) errors.push(`The explanation is longer than ${MAX_EXPLANATION_CHARS} characters.`);

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, content: { conceptId, stem, options, correctIndex: correctIndex as number, explanation } };
}
