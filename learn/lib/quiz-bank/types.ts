import type { QuizSource } from '@/lib/quiz/grade';

/** Instructor view of the question bank (quiz_items, supabase/07) and generation jobs (08). */
export type QuizItemStatus = 'pending' | 'approved' | 'rejected';

export interface QuizOption {
  text: string;
  misconceptionId: string | null;
  /** Shown after answering: why this option is wrong (or right). Null = not written yet. */
  feedback: string | null;
}

export interface QuizItemRow {
  id: string;
  classId: string;
  conceptId: string;
  stem: string;
  options: QuizOption[];
  correctIndex: number;
  explanation: string;
  sources: QuizSource[];
  status: QuizItemStatus;
  generatedBy: 'ai' | 'manual';
  createdAt: string;
  updatedAt: string;
}

/** The editable part of an item. */
export interface QuizItemContent {
  conceptId: string;
  stem: string;
  options: QuizOption[];
  correctIndex: number;
  explanation: string;
}

export interface QuizGenerationJob {
  id: string;
  conceptIds: string[];
  status: 'queued' | 'running' | 'completed' | 'failed';
  insertedCount: number;
  result: {
    concepts?: Record<string, { inserted?: number; skipped?: number; error?: string | null }>;
    ignored_concept_ids?: string[];
  };
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}
