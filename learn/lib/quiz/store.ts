import type { SupabaseClient } from '@supabase/supabase-js';
import type { QuizCheck, QuizSource } from '@/lib/quiz/grade';
import type { QuizItemPublic, RecentAttempt } from '@/lib/quiz/select';

/** Student-side quiz storage. The Supabase version runs every call as the student (RLS + RPC gates). */
export interface NewQuizAttempt {
  userId: string;
  classId: string;
  graphId: string;
  itemId: string;
  sessionId: string;
  conceptId: string;
  chosenIndex: number;
  correct: boolean;
  misconceptionId: string | null;
  masteryBefore: number;
  masteryAfter: number;
}

export class QuizAnswerRejectedError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404
  ) {
    super(message);
  }
}

export interface QuizStore {
  /** Approved items without answers (quiz_items_for_class). */
  listApprovedItems(classId: string, conceptIds?: string[]): Promise<QuizItemPublic[]>;
  /** The student's attempts in this class, newest first. */
  listRecentAttempts(userId: string, classId: string, limit: number): Promise<RecentAttempt[]>;
  /** Grades one answer (check_quiz_answer). Throws QuizAnswerRejectedError on a refusal. */
  checkAnswer(itemId: string, chosenIndex: number): Promise<QuizCheck>;
  insertAttempt(attempt: NewQuizAttempt): Promise<void>;
}

/** option_feedback from check_quiz_answer (migration 10); absent before it, which reads as []. */
function toFeedbackList(value: unknown): Array<string | null> {
  return Array.isArray(value) ? value.map((entry) => (typeof entry === 'string' && entry.trim() ? entry.trim() : null)) : [];
}

function toSources(value: unknown): QuizSource[] {
  return Array.isArray(value) ? value.filter((s): s is QuizSource => Boolean(s) && typeof s === 'object') : [];
}

export function createSupabaseQuizStore(client: SupabaseClient): QuizStore {
  return {
    async listApprovedItems(classId, conceptIds) {
      const { data, error } = await client.rpc('quiz_items_for_class', {
        p_class_id: classId,
        p_concept_ids: conceptIds && conceptIds.length > 0 ? conceptIds : null,
      });
      if (error) throw new Error(error.message);
      return (Array.isArray(data) ? data : []).map((row) => ({
        id: String(row.id),
        conceptId: String(row.concept_id),
        stem: String(row.stem),
        options: Array.isArray(row.options) ? row.options.map((o: unknown) => String(o ?? '')) : [],
      }));
    },

    async listRecentAttempts(userId, classId, limit) {
      const { data, error } = await client
        .from('quiz_attempts')
        .select('item_id, concept_id, session_id')
        .eq('user_id', userId)
        .eq('class_id', classId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw new Error(error.message);
      return (data ?? []).map((row) => ({ itemId: row.item_id, conceptId: row.concept_id, sessionId: row.session_id ?? null }));
    },

    async checkAnswer(itemId, chosenIndex) {
      const { data, error } = await client.rpc('check_quiz_answer', { p_item_id: itemId, p_chosen: chosenIndex });
      if (error) {
        if (error.code === 'P0002') throw new QuizAnswerRejectedError('That question is no longer available.', 404);
        if (error.code === '22023') throw new QuizAnswerRejectedError('That answer is not one of the options.', 400);
        throw new Error(error.message);
      }
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) throw new QuizAnswerRejectedError('That question is no longer available.', 404);
      return {
        conceptId: String(row.concept_id),
        correct: Boolean(row.correct),
        correctIndex: Number(row.correct_index),
        explanation: typeof row.explanation === 'string' ? row.explanation : '',
        sources: toSources(row.sources),
        chosenMisconceptionId: row.chosen_misconception_id ?? null,
        testedMisconceptionIds: Array.isArray(row.tested_misconception_ids) ? row.tested_misconception_ids.map(String) : [],
        optionFeedback: toFeedbackList(row.option_feedback),
      };
    },

    async insertAttempt(attempt) {
      const { error } = await client.from('quiz_attempts').insert({
        user_id: attempt.userId,
        class_id: attempt.classId,
        graph_id: attempt.graphId,
        item_id: attempt.itemId,
        session_id: attempt.sessionId,
        concept_id: attempt.conceptId,
        chosen_index: attempt.chosenIndex,
        correct: attempt.correct,
        misconception_id: attempt.misconceptionId,
        mastery_before: attempt.masteryBefore,
        mastery_after: attempt.masteryAfter,
      });
      if (error) throw new Error(error.message);
    },
  };
}
