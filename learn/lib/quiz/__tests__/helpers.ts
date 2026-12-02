import type { QuizCheck } from '@/lib/quiz/grade';
import type { QuizItemPublic, RecentAttempt } from '@/lib/quiz/select';
import { QuizAnswerRejectedError, type NewQuizAttempt, type QuizStore } from '@/lib/quiz/store';
import type { StoredLearnerState, TutorEvent, TutorStore } from '@/lib/tutor/session-store';
import type { ConceptGraphSpec } from '@/lib/tutor/types';

/** In-memory TutorStore with the Supabase store's optimistic-concurrency contract. */
export function memoryTutorStore(graph: { id: string; spec: ConceptGraphSpec } | null, initial: StoredLearnerState | null = null) {
  let row = initial;
  let clock = 0;
  const events: TutorEvent[] = [];
  const store: TutorStore = {
    async loadActiveGraph() {
      return graph;
    },
    async loadLearnerState() {
      return row ? structuredClone(row) : null;
    },
    async saveLearnerState(_user, _klass, next, expectedUpdatedAt) {
      if ((row?.updatedAt ?? null) !== expectedUpdatedAt) return 'conflict';
      clock += 1;
      row = { ...structuredClone(next), updatedAt: `t${clock}` };
      return 'ok';
    },
    async appendEvent(event) {
      events.push(event);
    },
  };
  return { store, events, current: () => row };
}

export interface BankItem extends QuizItemPublic {
  correctIndex: number;
  misconceptionIds: Array<string | null>;
  explanation?: string;
  feedback?: Array<string | null>;
}

/** In-memory QuizStore that grades like check_quiz_answer(). */
export function memoryQuizStore(bank: BankItem[], attempts: Array<NewQuizAttempt> = []) {
  const store: QuizStore = {
    async listApprovedItems(_classId, conceptIds) {
      return bank
        .filter((item) => !conceptIds || conceptIds.includes(item.conceptId))
        .map(({ id, conceptId, stem, options }) => ({ id, conceptId, stem, options }));
    },
    async listRecentAttempts(_user, _klass, limit) {
      return [...attempts]
        .reverse()
        .slice(0, limit)
        .map((a): RecentAttempt => ({ itemId: a.itemId, conceptId: a.conceptId, sessionId: a.sessionId }));
    },
    async checkAnswer(itemId, chosenIndex): Promise<QuizCheck> {
      const item = bank.find((i) => i.id === itemId);
      if (!item) throw new QuizAnswerRejectedError('That question is no longer available.', 404);
      if (chosenIndex >= item.options.length) throw new QuizAnswerRejectedError('That answer is not one of the options.', 400);
      return {
        conceptId: item.conceptId,
        correct: chosenIndex === item.correctIndex,
        correctIndex: item.correctIndex,
        explanation: item.explanation ?? 'Because.',
        sources: [{ file_name: 'lecture6.pdf', page: 25 }],
        chosenMisconceptionId: item.misconceptionIds[chosenIndex] ?? null,
        testedMisconceptionIds: [...new Set(item.misconceptionIds.filter((m): m is string => Boolean(m)))],
        optionFeedback: item.feedback ?? [],
      };
    },
    async insertAttempt(attempt) {
      attempts.push(attempt);
    },
  };
  return { store, attempts };
}

export function item(id: string, conceptId: string, extra: Partial<BankItem> = {}): BankItem {
  return {
    id,
    conceptId,
    stem: `Question ${id}?`,
    options: ['A', 'B', 'C', 'D'],
    correctIndex: 0,
    misconceptionIds: [null, null, null, null],
    ...extra,
  };
}
