/**
 * What the student reads after answering a quiz question. Every wrong answer gets an explanation of
 * the student's own choice, from the best source available:
 *   1. that option's feedback (written with the question, or added later by the instructor/AI),
 *   2. the misconception the option is tagged with,
 *   3. otherwise a plain statement of the right answer, next to the question's explanation.
 * Pure, so the fallbacks are testable.
 */
export interface AnswerFeedbackInput {
  correct: boolean;
  chosenIndex: number;
  correctIndex: number;
  options: string[];
  /** Aligned with options; may be shorter or empty for questions without per-option feedback. */
  optionFeedback: Array<string | null>;
  explanation: string;
  misconception: { id: string; description: string } | null;
}

export interface OptionReview {
  index: number;
  text: string;
  correct: boolean;
  chosen: boolean;
  feedback: string | null;
}

export interface AnswerFeedback {
  headline: string;
  chosenText: string;
  correctText: string;
  /** Why the student's choice is wrong. Always set for a wrong answer, null for a right one. */
  whyChosen: string | null;
  /** Why the right answer is right; null only if the question has no explanation at all. */
  whyCorrect: string | null;
  misconception: { id: string; description: string } | null;
  /** Every option with its feedback, for "Review all options". */
  review: OptionReview[];
}

const clean = (text: string | null | undefined) => (typeof text === 'string' && text.trim() ? text.trim() : null);

function sentence(text: string) {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  const lowered = trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
  return /[.!?]$/.test(lowered) ? lowered : `${lowered}.`;
}

export function buildAnswerFeedback(input: AnswerFeedbackInput): AnswerFeedback {
  const chosenText = input.options[input.chosenIndex] ?? '';
  const correctText = input.options[input.correctIndex] ?? '';
  const feedbackFor = (index: number) => clean(input.optionFeedback[index]);
  const explanation = clean(input.explanation);

  let whyChosen: string | null = null;
  if (!input.correct) {
    whyChosen =
      feedbackFor(input.chosenIndex) ??
      (input.misconception
        ? `This answer reflects a common misconception: the idea that ${sentence(input.misconception.description)}`
        : `“${chosenText}” isn’t right here: the correct answer is “${correctText}”.`);
  }
  const whyCorrect = input.correct
    ? feedbackFor(input.correctIndex) ?? explanation
    : explanation ?? feedbackFor(input.correctIndex);

  return {
    headline: input.correct ? 'Correct.' : 'Not quite.',
    chosenText,
    correctText,
    whyChosen,
    whyCorrect,
    misconception: input.correct ? null : input.misconception,
    review: input.options.map((text, index) => ({
      index,
      text,
      correct: index === input.correctIndex,
      chosen: index === input.chosenIndex,
      feedback: feedbackFor(index),
    })),
  };
}
