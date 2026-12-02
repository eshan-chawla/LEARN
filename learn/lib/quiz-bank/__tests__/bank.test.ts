import { describe, expect, it } from 'vitest';
import { AuthoringTriggerError, type AuthoringTask } from '@/lib/graph-authoring/modal-authoring';
import {
  bulkSetStatus,
  createItem,
  deleteItem,
  explainItem,
  getBank,
  startGeneration,
  STALLED_JOB_MS,
  updateItem,
  type QuizBankStore,
} from '@/lib/quiz-bank/service';
import type { QuizGenerationJob, QuizItemRow } from '@/lib/quiz-bank/types';
import { validateQuizItemContent } from '@/lib/quiz-bank/validate';
import type { ConceptGraphSpec } from '@/lib/tutor/types';
import { MINI_SPEC } from '@/lib/tutor/__tests__/fixtures';

const CLASS = 'c1';
const USER = 'u1';

const good = {
  conceptId: 'backprop',
  stem: '  Which way do gradients flow?  ',
  options: [
    { text: 'Backward from the loss', misconceptionId: null, feedback: null },
    { text: 'Forward from the input', misconceptionId: 'backprop.M1', feedback: null },
    { text: 'Both ways at once', misconceptionId: null, feedback: null },
    { text: 'They do not flow', misconceptionId: null, feedback: null },
  ],
  correctIndex: 0,
  explanation: 'The chain rule runs from the loss back.',
};

function memoryBank(spec: ConceptGraphSpec | null = MINI_SPEC) {
  const items = new Map<string, QuizItemRow>();
  const jobs: QuizGenerationJob[] = [];
  let n = 0;
  const store: QuizBankStore = {
    async loadActiveSpec() {
      return spec;
    },
    async listItems() {
      return [...items.values()];
    },
    async getItem(_c, id) {
      return items.get(id) ?? null;
    },
    async insertItem(classId, content, status) {
      const row: QuizItemRow = { id: `q${(n += 1)}`, classId, ...content, sources: [], status, generatedBy: 'manual', createdAt: 't', updatedAt: 't' };
      items.set(row.id, row);
      return row;
    },
    async updateItem(_c, id, patch) {
      const row = items.get(id);
      if (!row) return null;
      const next = { ...row, ...patch };
      items.set(id, next);
      return next;
    },
    async deleteItem(_c, id) {
      return items.delete(id);
    },
    async setStatus(_c, ids, status) {
      let changed = 0;
      for (const id of ids) {
        const row = items.get(id);
        if (row) {
          items.set(id, { ...row, status });
          changed += 1;
        }
      }
      return changed;
    },
    async listJobs() {
      return [...jobs].reverse();
    },
    async insertJob(_c, conceptIds) {
      const job: QuizGenerationJob = {
        id: `j${jobs.length + 1}`, conceptIds, status: 'queued', insertedCount: 0, result: {}, errorMessage: null,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      jobs.push(job);
      return job;
    },
    async failJob(_c, id, message) {
      const job = jobs.find((j) => j.id === id);
      if (job) Object.assign(job, { status: 'failed', errorMessage: message });
    },
  };
  return { store, items, jobs };
}

describe('validateQuizItemContent', () => {
  it('accepts and trims a good question', () => {
    const result = validateQuizItemContent(good, MINI_SPEC);
    expect(result.ok && result.content.stem).toBe('Which way do gradients flow?');
  });

  it.each([
    ['unknown concept', { conceptId: 'nope' }, 'Choose a concept'],
    ['empty stem', { stem: ' ' }, 'question text is empty'],
    ['too few options', { options: [{ text: 'only', misconceptionId: null }], correctIndex: 0 }, '2–6 options'],
    ['empty option', { options: [...good.options.slice(0, 3), { text: '', misconceptionId: null }] }, 'Option 4 is empty'],
    ['duplicate options', { options: [...good.options.slice(0, 3), { text: 'backward  FROM the loss', misconceptionId: null }] }, 'repeats'],
    ['correct index out of range', { correctIndex: 4 }, 'Mark which option'],
    ['misconception from another concept', { options: [good.options[0], { text: 'x', misconceptionId: 'chain_rule.M1' }] , correctIndex: 0 }, 'not a misconception of this concept'],
    ['tagged correct option', { correctIndex: 1 }, 'correct option cannot be tagged'],
  ])('rejects %s', (_label, patch, message) => {
    const result = validateQuizItemContent({ ...good, ...patch }, MINI_SPEC);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors.join(' ')).toContain(message);
  });
});

describe('question bank service', () => {
  it('creates instructor questions approved by default, pending on request', async () => {
    const { store } = memoryBank();
    expect(await createItem(store, { classId: CLASS, userId: USER, body: good })).toMatchObject({ ok: true, item: { status: 'approved' } });
    expect(await createItem(store, { classId: CLASS, userId: USER, body: { ...good, status: 'pending' } })).toMatchObject({ item: { status: 'pending' } });
    expect(await createItem(store, { classId: CLASS, userId: USER, body: { ...good, stem: '' } })).toMatchObject({ ok: false, status: 400 });
    expect(await createItem(memoryBank(null).store, { classId: CLASS, userId: USER, body: good })).toMatchObject({ ok: false, status: 409 });
  });

  it('updates status alone without re-validating content, and re-validates edited content', async () => {
    const { store } = memoryBank();
    const created = await createItem(store, { classId: CLASS, userId: USER, body: { ...good, status: 'pending' } });
    if (!created.ok) throw new Error('setup');
    const id = created.item.id;
    expect(await updateItem(store, { classId: CLASS, itemId: id, body: { status: 'approved' } })).toMatchObject({ item: { status: 'approved' } });
    expect(await updateItem(store, { classId: CLASS, itemId: id, body: { status: 'maybe' } })).toMatchObject({ status: 400 });
    expect(await updateItem(store, { classId: CLASS, itemId: id, body: { correctIndex: 1 } })).toMatchObject({ ok: false, status: 400 });
    expect(await updateItem(store, { classId: CLASS, itemId: id, body: { stem: 'New stem?' } })).toMatchObject({ item: { stem: 'New stem?', correctIndex: 0 } });
    expect(await updateItem(store, { classId: CLASS, itemId: id, body: {} })).toMatchObject({ status: 400 });
    expect(await updateItem(store, { classId: CLASS, itemId: 'nope', body: { status: 'approved' } })).toMatchObject({ status: 404 });
  });

  it('bulk-sets status and deletes', async () => {
    const { store } = memoryBank();
    const a = await createItem(store, { classId: CLASS, userId: USER, body: { ...good, status: 'pending' } });
    const b = await createItem(store, { classId: CLASS, userId: USER, body: { ...good, stem: 'Another?', status: 'pending' } });
    if (!a.ok || !b.ok) throw new Error('setup');
    expect(await bulkSetStatus(store, { classId: CLASS, body: { ids: [a.item.id, b.item.id, a.item.id], status: 'approved' } })).toEqual({ ok: true, updated: 2 });
    expect(await bulkSetStatus(store, { classId: CLASS, body: { ids: [], status: 'approved' } })).toMatchObject({ status: 400 });
    expect(await bulkSetStatus(store, { classId: CLASS, body: { ids: ['x'], status: 'nope' } })).toMatchObject({ status: 400 });
    expect(await deleteItem(store, CLASS, a.item.id)).toEqual({ ok: true });
    expect(await deleteItem(store, CLASS, a.item.id)).toMatchObject({ status: 404 });
    expect((await getBank(store, CLASS)).items).toHaveLength(1);
  });
});

describe('getBank', () => {
  it('still lists questions when the jobs table is missing', async () => {
    const { store } = memoryBank();
    await createItem(store, { classId: CLASS, userId: USER, body: good });
    const broken = { ...store, listJobs: async () => { throw new Error('relation "quiz_generation_jobs" does not exist'); } };
    expect(await getBank(broken, CLASS)).toMatchObject({ jobs: [] });
    expect((await getBank(broken, CLASS)).items).toHaveLength(1);
  });
});

describe('startGeneration', () => {
  const recording = () => {
    const calls: AuthoringTask[] = [];
    return { calls, trigger: async (task: AuthoringTask) => void calls.push(task) };
  };

  it('validates concepts and starts one run', async () => {
    const { store, jobs } = memoryBank();
    const { calls, trigger } = recording();
    const result = await startGeneration(store, trigger, { classId: CLASS, userId: USER, body: { conceptIds: ['backprop', 'chain_rule', 'backprop'] } });
    expect(result).toMatchObject({ ok: true, job: { status: 'queued', conceptIds: ['backprop', 'chain_rule'] } });
    expect(calls).toEqual([
      { task: 'generate_quiz', job_id: 'j1', class_id: CLASS, concept_ids: ['backprop', 'chain_rule'], created_by: USER, per_concept: 4 },
    ]);
    expect(jobs).toHaveLength(1);
  });

  it('rejects bad input', async () => {
    const { store } = memoryBank();
    const { trigger } = recording();
    const start = (body: unknown) => startGeneration(store, trigger, { classId: CLASS, userId: USER, body });
    expect(await start({ conceptIds: [] })).toMatchObject({ status: 400 });
    expect(await start({ conceptIds: ['ghost'] })).toMatchObject({ status: 400, error: 'Not in the published graph: ghost' });
    expect(await start({ conceptIds: ['backprop'], perConcept: 9 })).toMatchObject({ status: 400 });
    expect(await startGeneration(memoryBank(null).store, trigger, { classId: CLASS, userId: USER, body: { conceptIds: ['backprop'] } })).toMatchObject({ status: 409 });
  });

  it('blocks a second run while one is active, but not behind a stalled one', async () => {
    const { store, jobs } = memoryBank();
    const { trigger } = recording();
    const body = { conceptIds: ['backprop'] };
    await startGeneration(store, trigger, { classId: CLASS, userId: USER, body });
    expect(await startGeneration(store, trigger, { classId: CLASS, userId: USER, body })).toMatchObject({ status: 409 });
    const later = Date.parse(jobs[0].updatedAt) + STALLED_JOB_MS + 1;
    expect(await startGeneration(store, trigger, { classId: CLASS, userId: USER, body, now: later })).toMatchObject({ ok: true });
  });

  it('marks the run failed when the job cannot start', async () => {
    const { store, jobs } = memoryBank();
    const failing = async () => {
      throw new AuthoringTriggerError('not configured', 503);
    };
    expect(await startGeneration(store, failing, { classId: CLASS, userId: USER, body: { conceptIds: ['backprop'] } })).toMatchObject({ status: 503 });
    expect(jobs[0]).toMatchObject({ status: 'failed', errorMessage: 'not configured' });
  });
});

describe('per-option feedback', () => {
  it('validates and trims feedback, and rejects overly long feedback', () => {
    const options = good.options.map((o, i) => (i === 1 ? { ...o, feedback: '  Gradients start at the loss.  ' } : o));
    const result = validateQuizItemContent({ ...good, options }, MINI_SPEC);
    expect(result.ok && result.content.options.map((o) => o.feedback)).toEqual([null, 'Gradients start at the loss.', null, null]);

    const tooLong = good.options.map((o, i) => (i === 2 ? { ...o, feedback: 'x'.repeat(601) } : o));
    const rejected = validateQuizItemContent({ ...good, options: tooLong }, MINI_SPEC);
    expect(!rejected.ok && rejected.errors).toEqual(['The explanation for option 3 is longer than 600 characters.']);
  });
});

describe('explainItem', () => {
  async function seeded() {
    const bank = memoryBank();
    const created = await createItem(bank.store, { classId: CLASS, userId: USER, body: good });
    if (!created.ok) throw new Error('seed failed');
    return { ...bank, id: created.item.id };
  }

  it('fills in missing feedback with the model and keeps feedback that already exists', async () => {
    const { store, items, id } = await seeded();
    items.set(id, { ...items.get(id)!, options: items.get(id)!.options.map((o, i) => (i === 2 ? { ...o, feedback: 'Instructor wrote this.' } : o)) });
    const prompts: string[] = [];
    const result = await explainItem(
      store,
      async (prompt) => {
        prompts.push(prompt);
        return JSON.stringify({ feedback: ['Right.', 'Gradients start at the loss.', 'Model text.', 'They do flow.'] });
      },
      { classId: CLASS, itemId: id }
    );
    expect(result.ok && result.item.options.map((o) => o.feedback)).toEqual(['Right.', 'Gradients start at the loss.', 'Instructor wrote this.', 'They do flow.']);
    expect(result.ok && result.item.status).toBe('approved');
    expect(prompts[0]).toContain('gradients flow forward from the input to the loss');
    expect(prompts[0]).toContain('Backward from the loss [CORRECT]');
  });

  it('does nothing when every wrong option already has feedback', async () => {
    const { store, items, id } = await seeded();
    items.set(id, { ...items.get(id)!, options: items.get(id)!.options.map((o, i) => (i === 0 ? o : { ...o, feedback: 'Done.' })) });
    let calls = 0;
    const result = await explainItem(store, async () => ((calls += 1), '{}'), { classId: CLASS, itemId: id });
    expect(result.ok).toBe(true);
    expect(calls).toBe(0);
  });

  it('reports unusable replies, model failures and missing questions', async () => {
    const { store, id } = await seeded();
    expect(await explainItem(store, async () => 'no json here', { classId: CLASS, itemId: id })).toMatchObject({ ok: false, status: 502 });
    expect(await explainItem(store, async () => JSON.stringify({ feedback: ['only one'] }), { classId: CLASS, itemId: id })).toMatchObject({ ok: false, status: 502 });
    expect(
      await explainItem(store, async () => {
        throw new Error('quota');
      }, { classId: CLASS, itemId: id })
    ).toMatchObject({ ok: false, status: 502, error: expect.stringContaining('quota') });
    expect(await explainItem(store, async () => '{}', { classId: CLASS, itemId: 'missing' })).toMatchObject({ ok: false, status: 404 });
  });
});
