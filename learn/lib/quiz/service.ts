import { masteryView, type MasteryView } from '@/lib/tutor/api';
import { ConceptGraph } from '@/lib/tutor/concept-graph';
import { applyTurn, createInitialState, reconcileState } from '@/lib/tutor/learner-state';
import { withLearnerState, type TutorStore } from '@/lib/tutor/session-store';
import type { Observation } from '@/lib/tutor/types';
import { gradeToObservations, type QuizSource } from '@/lib/quiz/grade';
import { progressDelta } from '@/lib/quiz/progress';
import { selectNextItem, type QuizItemPublic } from '@/lib/quiz/select';
import { QuizAnswerRejectedError, type QuizStore } from '@/lib/quiz/store';

/**
 * Student quiz: pick the next question, grade an answer, and fold the evidence into the same
 * learner model the tutor uses (withLearnerState). Callers must have checked class membership.
 */
export type QuizResult<T> = ({ ok: true } & T) | { ok: false; status: 400 | 404 | 409; error: string };

/** How many past attempts are read to avoid repeats (covers RECENT_WINDOW plus a session). */
const ATTEMPT_LOOKBACK = 50;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidSessionId(value: unknown): value is string {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value);
}

/** Approved question counts per concept, so the map can mark concepts with nothing to ask. */
export async function getAvailability(store: QuizStore, classId: string): Promise<{ counts: Record<string, number> }> {
  const items = await store.listApprovedItems(classId);
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.conceptId] = (counts[item.conceptId] ?? 0) + 1;
  return { counts };
}

export async function getNextQuestion(
  quizStore: QuizStore,
  tutorStore: TutorStore,
  args: { userId: string; classId: string; sessionId: unknown; conceptId?: string | null; random?: () => number }
): Promise<QuizResult<{ item: QuizItemPublic | null }>> {
  if (!isValidSessionId(args.sessionId)) return { ok: false, status: 400, error: 'A valid session id is required.' };
  const active = await tutorStore.loadActiveGraph(args.classId);
  if (!active) return { ok: false, status: 404, error: 'This class has no concept graph yet.' };
  const graph = new ConceptGraph(active.spec);
  if (args.conceptId && !graph.has(args.conceptId)) return { ok: false, status: 404, error: 'That concept is not in the course graph.' };

  const [stored, items, recentAttempts] = await Promise.all([
    tutorStore.loadLearnerState(args.userId, args.classId),
    quizStore.listApprovedItems(args.classId, args.conceptId ? [args.conceptId] : undefined),
    quizStore.listRecentAttempts(args.userId, args.classId, ATTEMPT_LOOKBACK),
  ]);
  const state = stored ? reconcileState(stored.state, graph) : createInitialState(graph);
  const item = selectNextItem({
    graph,
    state,
    items,
    recentAttempts,
    sessionId: args.sessionId,
    focusConceptId: args.conceptId ?? null,
    random: args.random,
  });
  return { ok: true, item };
}

export interface AnswerRequest {
  itemId: string;
  chosenIndex: number;
  sessionId: string;
}

export function parseAnswerRequest(body: unknown): { ok: true; request: AnswerRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Request body must be a JSON object' };
  const { itemId, chosenIndex, sessionId } = body as Record<string, unknown>;
  if (typeof itemId !== 'string' || !itemId) return { ok: false, error: 'itemId is required' };
  if (typeof chosenIndex !== 'number' || !Number.isInteger(chosenIndex) || chosenIndex < 0) {
    return { ok: false, error: 'chosenIndex must be a non-negative integer' };
  }
  if (!isValidSessionId(sessionId)) return { ok: false, error: 'A valid sessionId is required' };
  return { ok: true, request: { itemId, chosenIndex, sessionId } };
}

export interface AnswerResult {
  conceptId: string;
  correct: boolean;
  chosenIndex: number;
  correctIndex: number;
  explanation: string;
  /** Feedback for each option, aligned with the options; [] when the question has none. */
  optionFeedback: Array<string | null>;
  /** The misconception the chosen wrong option reflects, if it is tagged with one. */
  chosenMisconceptionId: string | null;
  sources: QuizSource[];
  masteryBefore: number;
  masteryAfter: number;
  mastery: MasteryView;
  newlyMastered: string[];
  newlyReady: string[];
  warnings: string[];
}

class ConceptRemovedError extends Error {}

export async function answerQuestion(
  quizStore: QuizStore,
  tutorStore: TutorStore,
  args: { userId: string; classId: string } & AnswerRequest
): Promise<QuizResult<AnswerResult>> {
  const [recent, available] = await Promise.all([
    quizStore.listRecentAttempts(args.userId, args.classId, ATTEMPT_LOOKBACK),
    quizStore.listApprovedItems(args.classId),
  ]);
  // check_quiz_answer only checks membership of the item's own class; make sure the item belongs to
  // this class so evidence can't land in another class's learner model.
  if (!available.some((item) => item.id === args.itemId)) {
    return { ok: false, status: 404, error: 'That question is no longer available.' };
  }
  if (recent.some((a) => a.sessionId === args.sessionId && a.itemId === args.itemId)) {
    return { ok: false, status: 409, error: 'You already answered this question in this quiz.' };
  }

  let check;
  try {
    check = await quizStore.checkAnswer(args.itemId, args.chosenIndex);
  } catch (error) {
    if (error instanceof QuizAnswerRejectedError) return { ok: false, status: error.status, error: error.message };
    throw error;
  }

  let outcome;
  try {
    outcome = await withLearnerState(tutorStore, args, async ({ graph, session }) => {
      if (!graph.has(check.conceptId)) throw new ConceptRemovedError();
      const observations: Observation[] = gradeToObservations(check, graph, session.state);
      return {
        state: applyTurn(session.state, graph, observations),
        event: {
          source: 'quiz' as const,
          diagnosis: {
            source: 'quiz',
            itemId: args.itemId,
            chosenIndex: args.chosenIndex,
            correct: check.correct,
            targetConceptId: check.conceptId,
            observations,
          },
          decision: { type: 'quiz_answer', sessionId: args.sessionId, conceptId: check.conceptId },
        },
        result: null,
      };
    });
  } catch (error) {
    if (error instanceof ConceptRemovedError) {
      return { ok: false, status: 409, error: 'This question belongs to a concept that is no longer in the course graph.' };
    }
    throw error;
  }
  if (outcome.status === 'no_graph') return { ok: false, status: 404, error: 'This class has no concept graph yet.' };
  if (outcome.status === 'conflict') return { ok: false, status: 409, error: 'Your learner state changed in another tab. Please submit again.' };

  const graph = new ConceptGraph(outcome.spec);
  const masteryBefore = outcome.before.concepts[check.conceptId]?.mastery ?? 0;
  const masteryAfter = outcome.after.concepts[check.conceptId]?.mastery ?? 0;
  const warnings: string[] = [];
  if (outcome.eventError) warnings.push(`Event log write failed: ${outcome.eventError}`);
  try {
    await quizStore.insertAttempt({
      userId: args.userId,
      classId: args.classId,
      graphId: outcome.graphId,
      itemId: args.itemId,
      sessionId: args.sessionId,
      conceptId: check.conceptId,
      chosenIndex: args.chosenIndex,
      correct: check.correct,
      misconceptionId: check.correct ? null : check.chosenMisconceptionId,
      masteryBefore,
      masteryAfter,
    });
  } catch (error) {
    // Mastery is already saved; losing the attempt row only weakens repeat-avoidance.
    warnings.push(`Attempt log write failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  return {
    ok: true,
    conceptId: check.conceptId,
    correct: check.correct,
    chosenIndex: args.chosenIndex,
    correctIndex: check.correctIndex,
    explanation: check.explanation,
    optionFeedback: check.optionFeedback,
    chosenMisconceptionId: check.correct ? null : check.chosenMisconceptionId,
    sources: check.sources,
    masteryBefore: Number(masteryBefore.toFixed(4)),
    masteryAfter: Number(masteryAfter.toFixed(4)),
    mastery: masteryView(outcome.spec, outcome.after),
    ...progressDelta(graph, outcome.before, outcome.after),
    warnings,
  };
}
