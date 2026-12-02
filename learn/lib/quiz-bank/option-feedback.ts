import type { AskAiModel } from '@/lib/ask-ai/models';
import { extractJsonObject } from '@/lib/tutor/critic';
import type { ConceptSpec } from '@/lib/tutor/types';
import type { QuizItemRow, QuizOption } from '@/lib/quiz-bank/types';
import { MAX_FEEDBACK_CHARS } from '@/lib/quiz-bank/validate';

/**
 * Per-option feedback for questions that don't have it yet (written before migration 10, or by an
 * instructor who left it blank). One model call per question, from the question's own content: the
 * stem, options, correct answer, explanation and the concept's catalogued misconceptions. Existing
 * feedback is kept, so an instructor's edits are never overwritten.
 */
export const OPTION_FEEDBACK_MODEL: AskAiModel = 'gemini-2.5-flash';

const letter = (index: number) => String.fromCharCode(65 + index);

/** True when at least one wrong option has no feedback (the correct option's is optional). */
export function needsOptionFeedback(item: Pick<QuizItemRow, 'options' | 'correctIndex'>): boolean {
  return item.options.some((option, index) => index !== item.correctIndex && !option.feedback?.trim());
}

export function buildOptionFeedbackPrompt(
  item: Pick<QuizItemRow, 'stem' | 'options' | 'correctIndex' | 'explanation'>,
  concept: Pick<ConceptSpec, 'id' | 'name' | 'description' | 'misconceptions'> | null,
  course: string
): string {
  const misconceptions = new Map((concept?.misconceptions ?? []).map((m) => [m.id, m.description]));
  const options = item.options
    .map((option, index) => {
      const tags = [
        index === item.correctIndex ? 'CORRECT' : 'wrong',
        option.misconceptionId && misconceptions.has(option.misconceptionId)
          ? `reflects the misconception: ${misconceptions.get(option.misconceptionId)}`
          : '',
      ].filter(Boolean);
      return `${letter(index)}. ${option.text} [${tags.join('; ')}]`;
    })
    .join('\n');
  return [
    `You are writing feedback for a multiple-choice question in the course "${course || 'this course'}".`,
    concept
      ? `Concept: ${concept.name || concept.id}${concept.description ? ` (${concept.description})` : ''}`
      : '',
    '',
    `Question: ${item.stem}`,
    options,
    item.explanation ? `Instructor's explanation of the answer: ${item.explanation}` : '',
    '',
    'For EACH option, in order, write 1-2 sentences addressed to a student who picked it:',
    '- wrong option: say why it is tempting and exactly why it is wrong; if it reflects a misconception, name the',
    '  mistaken idea and state what is actually true. Do not just say "this is incorrect".',
    '- correct option: say why it is right in your own words.',
    'Stay consistent with the explanation above; do not introduce facts it does not support.',
    `Keep each entry under ${Math.floor(MAX_FEEDBACK_CHARS * 0.6)} characters. Do not refer to options by letter.`,
    '',
    `Answer with JSON only: {"feedback": [${item.options.map(() => '"..."').join(', ')}]}`,
  ]
    .filter((line, index, lines) => line !== '' || lines[index - 1] !== '')
    .join('\n');
}

/** The model's feedback list, aligned with the options; null if the reply can't be used. */
export function parseOptionFeedback(raw: string, optionCount: number): Array<string | null> | null {
  let data: unknown;
  try {
    data = extractJsonObject(raw);
  } catch {
    return null;
  }
  const list = data && typeof data === 'object' ? (data as Record<string, unknown>).feedback : null;
  if (!Array.isArray(list) || list.length !== optionCount) return null;
  const cleaned = list.map((entry) => {
    const text = typeof entry === 'string' ? entry.replace(/\s+/g, ' ').trim() : '';
    if (!text) return null;
    return text.length > MAX_FEEDBACK_CHARS ? `${text.slice(0, MAX_FEEDBACK_CHARS - 1).trimEnd()}…` : text;
  });
  return cleaned.some(Boolean) ? cleaned : null;
}

/** Fills in missing feedback only; options that already have feedback keep it. */
export function mergeOptionFeedback(options: QuizOption[], generated: Array<string | null>): QuizOption[] {
  return options.map((option, index) => (option.feedback?.trim() ? option : { ...option, feedback: generated[index] ?? null }));
}
