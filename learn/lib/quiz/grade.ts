import type { ConceptGraph } from '@/lib/tutor/concept-graph';
import type { LearnerState, Observation } from '@/lib/tutor/types';

/** What check_quiz_answer() returns for one answered item (supabase/07_GRAPH_AUTHORING.sql, 10_QUIZ_FEEDBACK.sql). */
export interface QuizCheck {
  conceptId: string;
  correct: boolean;
  correctIndex: number;
  explanation: string;
  sources: QuizSource[];
  chosenMisconceptionId: string | null;
  testedMisconceptionIds: string[];
  /** Per-option feedback aligned with the options (supabase/10); empty before that migration. */
  optionFeedback: Array<string | null>;
}

export interface QuizSource {
  file_name?: string;
  title?: string;
  page?: number;
}

/**
 * κ for misconception evidence from picking a tagged distractor. Below τ_μ (0.6) on purpose: one
 * pick of an attractive wrong option is a hint, two make the misconception active.
 */
export const QUIZ_MISCONCEPTION_CONFIDENCE = 0.5;

/**
 * Turns one graded multiple-choice answer into learner-model observations.
 *
 *  - Correctness is full-confidence evidence (κ = 1): BKT's pGuess/pSlip already model lucky
 *    guesses and careless slips.
 *  - A wrong option tagged with a misconception adds separate, ungraded evidence for it at
 *    QUIZ_MISCONCEPTION_CONFIDENCE (so mastery isn't updated twice).
 *  - A correct answer to an item whose distractors embody a misconception the student currently
 *    holds counts as passing that misconception's probe, which weakens it (the strongest one if
 *    several are tested).
 *
 * Misconception ids that are not in the graph any more are ignored.
 */
export function gradeToObservations(check: QuizCheck, graph: ConceptGraph, state: LearnerState): Observation[] {
  const known = (id: string | null | undefined): id is string => Boolean(id && graph.getMisconception(id));

  if (!check.correct) {
    const observations: Observation[] = [{ conceptId: check.conceptId, correct: false, confidence: 1 }];
    if (known(check.chosenMisconceptionId)) {
      observations.push({
        conceptId: check.conceptId,
        correct: null,
        misconceptionId: check.chosenMisconceptionId,
        confidence: QUIZ_MISCONCEPTION_CONFIDENCE,
      });
    }
    return observations;
  }

  const held = check.testedMisconceptionIds
    .filter(known)
    .map((id) => {
      const owner = graph.getMisconception(id)!.conceptId;
      return { id, confidence: state.concepts[owner]?.misconceptions[id]?.confidence ?? 0 };
    })
    .filter((m) => m.confidence > 0)
    .sort((a, b) => b.confidence - a.confidence);

  return [
    {
      conceptId: check.conceptId,
      correct: true,
      confidence: 1,
      ...(held.length > 0 ? { probeOfMisconceptionId: held[0].id } : {}),
    },
  ];
}
