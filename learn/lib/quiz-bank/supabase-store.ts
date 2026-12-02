import type { SupabaseClient } from '@supabase/supabase-js';
import type { QuizSource } from '@/lib/quiz/grade';
import type { QuizBankStore } from '@/lib/quiz-bank/service';
import type { QuizGenerationJob, QuizItemContent, QuizItemRow, QuizItemStatus, QuizOption } from '@/lib/quiz-bank/types';
import type { ConceptGraphSpec } from '@/lib/tutor/types';

/**
 * QuizBankStore on quiz_items (07) and quiz_generation_jobs (08). Pass a client created with the
 * user's access token: RLS limits both tables to class editors.
 */
const ITEM_COLUMNS = 'id, class_id, concept_id, stem, options, correct_index, explanation, sources, status, generated_by, created_at, updated_at';
const JOB_COLUMNS = 'id, concept_ids, status, inserted_count, result, error_message, created_at, updated_at';

type ItemRecord = {
  id: string;
  class_id: string;
  concept_id: string;
  stem: string;
  options: unknown;
  correct_index: number;
  explanation: string | null;
  sources: unknown;
  status: QuizItemStatus;
  generated_by: 'ai' | 'manual';
  created_at: string;
  updated_at: string;
};

export function toQuizItemRow(record: ItemRecord): QuizItemRow {
  const options: QuizOption[] = (Array.isArray(record.options) ? record.options : []).map((option) => {
    const o = (option && typeof option === 'object' ? option : {}) as Record<string, unknown>;
    return {
      text: String(o.text ?? ''),
      misconceptionId: typeof o.misconception_id === 'string' && o.misconception_id ? o.misconception_id : null,
      feedback: typeof o.feedback === 'string' && o.feedback.trim() ? o.feedback.trim() : null,
    };
  });
  return {
    id: record.id,
    classId: record.class_id,
    conceptId: record.concept_id,
    stem: record.stem,
    options,
    correctIndex: record.correct_index,
    explanation: record.explanation ?? '',
    sources: (Array.isArray(record.sources) ? record.sources : []) as QuizSource[],
    status: record.status,
    generatedBy: record.generated_by,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
  };
}

function toJob(record: Record<string, unknown>): QuizGenerationJob {
  return {
    id: String(record.id),
    conceptIds: Array.isArray(record.concept_ids) ? record.concept_ids.map(String) : [],
    status: record.status as QuizGenerationJob['status'],
    insertedCount: Number(record.inserted_count ?? 0),
    result: (record.result && typeof record.result === 'object' ? record.result : {}) as QuizGenerationJob['result'],
    errorMessage: typeof record.error_message === 'string' ? record.error_message : null,
    createdAt: String(record.created_at),
    updatedAt: String(record.updated_at),
  };
}

function contentColumns(content: Partial<QuizItemContent>) {
  return {
    ...(content.conceptId !== undefined ? { concept_id: content.conceptId } : {}),
    ...(content.stem !== undefined ? { stem: content.stem } : {}),
    ...(content.options !== undefined
      ? { options: content.options.map((o) => ({ text: o.text, misconception_id: o.misconceptionId, feedback: o.feedback ?? null })) }
      : {}),
    ...(content.correctIndex !== undefined ? { correct_index: content.correctIndex } : {}),
    ...(content.explanation !== undefined ? { explanation: content.explanation } : {}),
  };
}

export function createSupabaseQuizBankStore(client: SupabaseClient): QuizBankStore {
  return {
    async loadActiveSpec(classId) {
      const { data, error } = await client
        .from('concept_graphs')
        .select('spec')
        .eq('class_id', classId)
        .eq('is_active', true)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? (data.spec as ConceptGraphSpec) : null;
    },

    async listItems(classId) {
      const { data, error } = await client
        .from('quiz_items')
        .select(ITEM_COLUMNS)
        .eq('class_id', classId)
        .order('concept_id', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) throw new Error(error.message);
      return (data ?? []).map((row) => toQuizItemRow(row as ItemRecord));
    },

    async getItem(classId, itemId) {
      const { data, error } = await client.from('quiz_items').select(ITEM_COLUMNS).eq('class_id', classId).eq('id', itemId).maybeSingle();
      if (error) throw new Error(error.message);
      return data ? toQuizItemRow(data as ItemRecord) : null;
    },

    async insertItem(classId, content, status, createdBy) {
      const { data, error } = await client
        .from('quiz_items')
        .insert({ class_id: classId, ...contentColumns(content), status, generated_by: 'manual', created_by: createdBy, sources: [] })
        .select(ITEM_COLUMNS)
        .single();
      if (error) throw new Error(error.message);
      return toQuizItemRow(data as ItemRecord);
    },

    async updateItem(classId, itemId, patch) {
      const { status, ...content } = patch;
      const { data, error } = await client
        .from('quiz_items')
        .update({ ...contentColumns(content), ...(status ? { status } : {}), updated_at: new Date().toISOString() })
        .eq('class_id', classId)
        .eq('id', itemId)
        .select(ITEM_COLUMNS);
      if (error) throw new Error(error.message);
      return Array.isArray(data) && data.length > 0 ? toQuizItemRow(data[0] as ItemRecord) : null;
    },

    async deleteItem(classId, itemId) {
      const { data, error } = await client.from('quiz_items').delete().eq('class_id', classId).eq('id', itemId).select('id');
      if (error) throw new Error(error.message);
      return Array.isArray(data) && data.length > 0;
    },

    async setStatus(classId, itemIds, status) {
      const { data, error } = await client
        .from('quiz_items')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('class_id', classId)
        .in('id', itemIds)
        .select('id');
      if (error) throw new Error(error.message);
      return Array.isArray(data) ? data.length : 0;
    },

    async listJobs(classId, limit) {
      const { data, error } = await client
        .from('quiz_generation_jobs')
        .select(JOB_COLUMNS)
        .eq('class_id', classId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw new Error(error.message);
      return (data ?? []).map((row) => toJob(row as Record<string, unknown>));
    },

    async insertJob(classId, conceptIds, createdBy) {
      const { data, error } = await client
        .from('quiz_generation_jobs')
        .insert({ class_id: classId, concept_ids: conceptIds, created_by: createdBy })
        .select(JOB_COLUMNS)
        .single();
      if (error) throw new Error(error.message);
      return toJob(data as Record<string, unknown>);
    },

    async failJob(classId, jobId, message) {
      const { error } = await client
        .from('quiz_generation_jobs')
        .update({ status: 'failed', error_message: message.slice(0, 500), updated_at: new Date().toISOString() })
        .eq('class_id', classId)
        .eq('id', jobId);
      if (error) throw new Error(error.message);
    },
  };
}
