import { AuthoringTriggerError, type AuthoringTrigger } from '@/lib/graph-authoring/modal-authoring';
import type { ConceptGraphSpec } from '@/lib/tutor/types';
import type { QuizGenerationJob, QuizItemContent, QuizItemRow, QuizItemStatus } from '@/lib/quiz-bank/types';
import { buildOptionFeedbackPrompt, mergeOptionFeedback, needsOptionFeedback, parseOptionFeedback } from '@/lib/quiz-bank/option-feedback';
import { isQuizItemStatus, validateQuizItemContent } from '@/lib/quiz-bank/validate';

/**
 * Instructor question bank: list, write, edit, approve/reject, and AI generation runs. Callers must
 * have checked that the user is a class editor; RLS enforces it again (students can't read the bank).
 */
export interface QuizBankStore {
  loadActiveSpec(classId: string): Promise<ConceptGraphSpec | null>;
  listItems(classId: string): Promise<QuizItemRow[]>;
  getItem(classId: string, itemId: string): Promise<QuizItemRow | null>;
  insertItem(classId: string, content: QuizItemContent, status: QuizItemStatus, createdBy: string): Promise<QuizItemRow>;
  updateItem(classId: string, itemId: string, patch: Partial<QuizItemContent> & { status?: QuizItemStatus }): Promise<QuizItemRow | null>;
  deleteItem(classId: string, itemId: string): Promise<boolean>;
  /** Returns how many rows changed. */
  setStatus(classId: string, itemIds: string[], status: QuizItemStatus): Promise<number>;
  listJobs(classId: string, limit: number): Promise<QuizGenerationJob[]>;
  insertJob(classId: string, conceptIds: string[], createdBy: string): Promise<QuizGenerationJob>;
  failJob(classId: string, jobId: string, message: string): Promise<void>;
}

export type BankResult<T> = ({ ok: true } & T) | { ok: false; status: 400 | 404 | 409 | 502 | 503; error: string; issues?: string[] };

export const MAX_CONCEPTS_PER_RUN = 40;
export const MAX_BULK_ITEMS = 200;
export const DEFAULT_PER_CONCEPT = 4;
/** A queued/running job older than this is treated as stalled and no longer blocks a new run. */
export const STALLED_JOB_MS = 20 * 60 * 1000;
const RECENT_JOBS = 5;

const NO_GRAPH = 'Publish a concept graph before adding questions.';

function isActiveJob(job: QuizGenerationJob, now: number) {
  return (job.status === 'queued' || job.status === 'running') && now - Date.parse(job.updatedAt) < STALLED_JOB_MS;
}

export async function getBank(store: QuizBankStore, classId: string): Promise<{ items: QuizItemRow[]; jobs: QuizGenerationJob[] }> {
  // Jobs are optional for reading the bank (migration 08 may not be applied yet).
  const [items, jobs] = await Promise.all([store.listItems(classId), store.listJobs(classId, RECENT_JOBS).catch(() => [])]);
  return { items, jobs };
}

export async function createItem(
  store: QuizBankStore,
  args: { classId: string; userId: string; body: unknown }
): Promise<BankResult<{ item: QuizItemRow }>> {
  const spec = await store.loadActiveSpec(args.classId);
  if (!spec) return { ok: false, status: 409, error: NO_GRAPH };
  const checked = validateQuizItemContent(args.body, spec);
  if (!checked.ok) return { ok: false, status: 400, error: checked.errors[0], issues: checked.errors };
  const requested = (args.body as Record<string, unknown>).status;
  // An instructor-written question is approved unless they say otherwise.
  const status = isQuizItemStatus(requested) ? requested : 'approved';
  return { ok: true, item: await store.insertItem(args.classId, checked.content, status, args.userId) };
}

const CONTENT_FIELDS = ['conceptId', 'stem', 'options', 'correctIndex', 'explanation'] as const;

/** PATCH: { status } and/or any content fields; edited content is re-validated as a whole. */
export async function updateItem(
  store: QuizBankStore,
  args: { classId: string; itemId: string; body: unknown }
): Promise<BankResult<{ item: QuizItemRow }>> {
  if (!args.body || typeof args.body !== 'object' || Array.isArray(args.body)) {
    return { ok: false, status: 400, error: 'Request body must be a JSON object' };
  }
  const body = args.body as Record<string, unknown>;
  if (body.status !== undefined && !isQuizItemStatus(body.status)) {
    return { ok: false, status: 400, error: 'status must be pending, approved or rejected' };
  }
  const current = await store.getItem(args.classId, args.itemId);
  if (!current) return { ok: false, status: 404, error: 'Question not found.' };

  const patch: Partial<QuizItemContent> & { status?: QuizItemStatus } = {};
  if (isQuizItemStatus(body.status)) patch.status = body.status;
  if (CONTENT_FIELDS.some((field) => body[field] !== undefined)) {
    const spec = await store.loadActiveSpec(args.classId);
    if (!spec) return { ok: false, status: 409, error: NO_GRAPH };
    const merged = { ...current, ...Object.fromEntries(CONTENT_FIELDS.filter((f) => body[f] !== undefined).map((f) => [f, body[f]])) };
    const checked = validateQuizItemContent(merged, spec);
    if (!checked.ok) return { ok: false, status: 400, error: checked.errors[0], issues: checked.errors };
    Object.assign(patch, checked.content);
  }
  if (Object.keys(patch).length === 0) return { ok: false, status: 400, error: 'Nothing to update.' };

  const item = await store.updateItem(args.classId, args.itemId, patch);
  return item ? { ok: true, item } : { ok: false, status: 404, error: 'Question not found.' };
}

export async function deleteItem(store: QuizBankStore, classId: string, itemId: string): Promise<BankResult<object>> {
  return (await store.deleteItem(classId, itemId)) ? { ok: true } : { ok: false, status: 404, error: 'Question not found.' };
}

export async function bulkSetStatus(
  store: QuizBankStore,
  args: { classId: string; body: unknown }
): Promise<BankResult<{ updated: number }>> {
  const body = (args.body && typeof args.body === 'object' ? args.body : {}) as Record<string, unknown>;
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((id): id is string => typeof id === 'string' && id.length > 0))] : [];
  if (ids.length === 0 || ids.length > MAX_BULK_ITEMS) return { ok: false, status: 400, error: `ids must list 1–${MAX_BULK_ITEMS} questions` };
  if (!isQuizItemStatus(body.status)) return { ok: false, status: 400, error: 'status must be pending, approved or rejected' };
  return { ok: true, updated: await store.setStatus(args.classId, ids, body.status) };
}

/**
 * Starts an AI generation run for some concepts of the published graph. Questions arrive as
 * 'pending'; students never see them until an instructor approves them.
 */
export async function startGeneration(
  store: QuizBankStore,
  trigger: AuthoringTrigger,
  args: { classId: string; userId: string; body: unknown; now?: number }
): Promise<BankResult<{ job: QuizGenerationJob }>> {
  const body = (args.body && typeof args.body === 'object' ? args.body : {}) as Record<string, unknown>;
  const requested = Array.isArray(body.conceptIds)
    ? [...new Set(body.conceptIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
    : [];
  if (requested.length === 0 || requested.length > MAX_CONCEPTS_PER_RUN) {
    return { ok: false, status: 400, error: `Choose 1–${MAX_CONCEPTS_PER_RUN} concepts.` };
  }
  const perConcept = body.perConcept === undefined ? DEFAULT_PER_CONCEPT : body.perConcept;
  if (typeof perConcept !== 'number' || !Number.isInteger(perConcept) || perConcept < 1 || perConcept > 6) {
    return { ok: false, status: 400, error: 'perConcept must be an integer from 1 to 6' };
  }

  const spec = await store.loadActiveSpec(args.classId);
  if (!spec) return { ok: false, status: 409, error: NO_GRAPH };
  const known = new Set(spec.concepts.map((c) => c.id));
  const unknown = requested.filter((id) => !known.has(id));
  if (unknown.length > 0) return { ok: false, status: 400, error: `Not in the published graph: ${unknown.join(', ')}` };

  const now = args.now ?? Date.now();
  if ((await store.listJobs(args.classId, RECENT_JOBS)).some((job) => isActiveJob(job, now))) {
    return { ok: false, status: 409, error: 'Questions are already being generated for this class. Wait for that run to finish.' };
  }

  const job = await store.insertJob(args.classId, requested, args.userId);
  try {
    await trigger({
      task: 'generate_quiz',
      job_id: job.id,
      class_id: args.classId,
      concept_ids: requested,
      created_by: args.userId,
      per_concept: perConcept,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await store.failJob(args.classId, job.id, message).catch(() => undefined);
    if (error instanceof AuthoringTriggerError) return { ok: false, status: error.status, error: message };
    throw error;
  }
  return { ok: true, job };
}

/**
 * POST …/quiz-items/[itemId]/explain: writes the missing per-option feedback for one question with
 * the model (`complete` returns the raw JSON reply). Feedback the instructor already wrote is kept;
 * the question's status doesn't change.
 */
export async function explainItem(
  store: QuizBankStore,
  complete: (prompt: string) => Promise<string>,
  args: { classId: string; itemId: string }
): Promise<BankResult<{ item: QuizItemRow }>> {
  const [spec, current] = await Promise.all([store.loadActiveSpec(args.classId), store.getItem(args.classId, args.itemId)]);
  if (!current) return { ok: false, status: 404, error: 'Question not found.' };
  if (!needsOptionFeedback(current)) return { ok: true, item: current };
  const concept = spec?.concepts.find((c) => c.id === current.conceptId) ?? null;

  let raw: string;
  try {
    raw = await complete(buildOptionFeedbackPrompt(current, concept, spec?.course ?? ''));
  } catch (error) {
    return { ok: false, status: 502, error: `The AI service failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  const generated = parseOptionFeedback(raw, current.options.length);
  if (!generated) return { ok: false, status: 502, error: 'The AI reply could not be used. Please try again.' };

  const item = await store.updateItem(args.classId, args.itemId, { options: mergeOptionFeedback(current.options, generated) });
  return item ? { ok: true, item } : { ok: false, status: 404, error: 'Question not found.' };
}
