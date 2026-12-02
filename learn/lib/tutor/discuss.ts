/**
 * Messages pre-filled into the tutor chat by "Discuss with tutor" (after a quiz answer, or from a
 * concept with a suspected misconception) and "Learn with tutor". They are written in the
 * student's voice so the student can edit them before sending, and they carry the context the
 * tutor needs (the question, the chosen and correct answers, the suspected misconception).
 */
/** Same limit as MAX_MESSAGE_CHARS in lib/tutor/api.ts (kept local so client code stays light). */
export const MAX_PROMPT_CHARS = 4000;

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

const finish = (text: string) => clip(text, MAX_PROMPT_CHARS);

export function quizDiscussionPrompt(input: {
  conceptName: string;
  stem: string;
  chosenText: string;
  correctText: string;
  correct: boolean;
  misconceptionDescription?: string | null;
}): string {
  const stem = clip(input.stem, 600);
  const chosen = clip(input.chosenText, 300);
  const right = clip(input.correctText, 300);
  if (input.correct) {
    return finish(
      `I answered this ${input.conceptName} question correctly ("${right}"), but I want to be sure I really understand it: ` +
        `"${stem}" Can you explain the idea behind the answer and then give me a harder follow-up question?`
    );
  }
  const suspicion = input.misconceptionDescription
    ? ` I think I might be assuming that ${clip(input.misconceptionDescription, 300).replace(/[.!?]$/, '')}.`
    : '';
  return finish(
    `I'm working on ${input.conceptName}. For the quiz question "${stem}" I chose "${chosen}", but the correct answer is "${right}".` +
      `${suspicion} Can you help me understand why my answer is wrong and what the key idea is? Then check my understanding with a question.`
  );
}

export function misconceptionDiscussionPrompt(input: { conceptName: string; description: string }): string {
  return finish(
    `I might be confused about ${input.conceptName}. My answers suggest I may think that ` +
      `${clip(input.description, 400).replace(/[.!?]$/, '')}. Can you help me see what's actually true, step by step, ` +
      `and then check my understanding?`
  );
}

export function learnConceptPrompt(input: { conceptName: string; prerequisiteNames?: string[] }): string {
  const known = (input.prerequisiteNames ?? []).slice(0, 4);
  return finish(
    `Can you teach me ${input.conceptName}? ` +
      (known.length > 0 ? `Start from what it builds on (${known.join(', ')}), ` : 'Start from the basics, ') +
      `explain it step by step, and check my understanding as we go.`
  );
}
