import { describe, expect, it } from 'vitest';
import {
  createDraft,
  deleteDraft,
  getOverview,
  parseCreateDraftRequest,
  publishDraft,
  PublishRejectedError,
  parseAiDraftRequest,
  saveDraft,
  startAiDraft,
  type DraftRow,
  type GraphAuthoringStore,
  type GraphVersionRow,
} from '@/lib/graph-authoring/service';
import { AuthoringTriggerError, type AuthoringTask } from '@/lib/graph-authoring/modal-authoring';
import type { ConceptGraphSpec } from '@/lib/tutor/types';
import { MINI_SPEC } from '@/lib/tutor/__tests__/fixtures';

const CLASS = 'class-1';
const USER = 'user-1';

/** In-memory store with the same contract as the Supabase one (concurrency, atomic publish). */
function memoryStore(versions: GraphVersionRow[] = []) {
  const drafts = new Map<string, DraftRow>();
  let clock = 0;
  const now = () => `t${(clock += 1)}`;
  const store: GraphAuthoringStore = {
    async listVersions() {
      return [...versions].sort((a, b) => b.version - a.version);
    },
    async listDrafts() {
      return [...drafts.values()].filter((d) => d.status !== 'published');
    },
    async getDraft(_classId, id) {
      return drafts.has(id) ? structuredClone(drafts.get(id)!) : null;
    },
    async insertDraft(draft) {
      const row: DraftRow = {
        id: `d${drafts.size + 1}`,
        classId: draft.classId,
        baseGraphId: draft.baseGraphId,
        source: draft.source,
        status: draft.status,
        errorMessage: null,
        spec: structuredClone(draft.spec),
        provenance: draft.provenance,
        publishedGraphId: null,
        createdAt: now(),
        updatedAt: `t${clock}`,
      };
      drafts.set(row.id, row);
      return structuredClone(row);
    },
    async updateDraftSpec(_classId, id, spec, expected) {
      const row = drafts.get(id);
      if (!row) return null;
      if (row.updatedAt !== expected) return 'conflict';
      const next = { ...row, spec: structuredClone(spec), updatedAt: now() };
      drafts.set(id, next);
      return structuredClone(next);
    },
    async deleteDraft(_classId, id) {
      return drafts.delete(id);
    },
    async failDraft(_classId, id, message) {
      const row = drafts.get(id);
      if (row?.status === 'generating') drafts.set(id, { ...row, status: 'failed', errorMessage: message, updatedAt: now() });
    },
    async publishDraft(id) {
      const row = drafts.get(id);
      if (!row) throw new PublishRejectedError('Draft not found.', 404);
      versions.forEach((v) => (v.isActive = false));
      const version = Math.max(0, ...versions.map((v) => v.version)) + 1;
      const graphId = `g${version}`;
      versions.push({ id: graphId, version, isActive: true, createdAt: now(), spec: structuredClone(row.spec) });
      drafts.set(id, { ...row, status: 'published', publishedGraphId: graphId });
      return { graphId, version };
    },
  };
  return { store, versions, drafts };
}

const published = (spec: ConceptGraphSpec = MINI_SPEC): GraphVersionRow => ({ id: 'g1', version: 1, isActive: true, createdAt: 't0', spec });

describe('parseCreateDraftRequest', () => {
  it('accepts the four ways to start a draft and rejects the rest', () => {
    expect(parseCreateDraftRequest({ from: 'active' })).toEqual({ ok: true, from: { kind: 'active' } });
    expect(parseCreateDraftRequest({ from: 'empty', course: 'x' })).toEqual({ ok: true, from: { kind: 'empty', course: 'x' } });
    expect(parseCreateDraftRequest({ from: 'version', graphId: 'g1' })).toEqual({ ok: true, from: { kind: 'version', graphId: 'g1' } });
    expect(parseCreateDraftRequest({ from: 'import', spec: {} })).toMatchObject({ ok: true });
    expect(parseCreateDraftRequest({ from: 'version' })).toMatchObject({ ok: false });
    expect(parseCreateDraftRequest({ from: 'import' })).toMatchObject({ ok: false });
    expect(parseCreateDraftRequest({ from: 'magic' })).toMatchObject({ ok: false });
    expect(parseCreateDraftRequest([])).toMatchObject({ ok: false });
  });
});

describe('graph authoring service', () => {
  it('copies the active graph into a new draft and reports its validation', async () => {
    const { store } = memoryStore([published()]);
    const result = await createDraft(store, { classId: CLASS, userId: USER, from: { kind: 'active' } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft).toMatchObject({ baseGraphId: 'g1', source: 'manual', status: 'ready' });
    expect(result.draft.spec).toEqual(MINI_SPEC);
    expect(result.validation.errors).toEqual([]);
  });

  it('returns 404 when copying a graph that does not exist', async () => {
    const { store } = memoryStore();
    expect(await createDraft(store, { classId: CLASS, userId: USER, from: { kind: 'active' } })).toMatchObject({ ok: false, status: 404 });
    expect(await createDraft(store, { classId: CLASS, userId: USER, from: { kind: 'version', graphId: 'nope' } })).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it('imports any graph-shaped JSON (errors allowed in a draft) but rejects non-graphs and huge payloads', async () => {
    const { store } = memoryStore();
    const broken = { ...MINI_SPEC, edges: [...MINI_SPEC.edges, { from: 'backprop', to: 'derivatives' }] };
    const imported = await createDraft(store, { classId: CLASS, userId: USER, from: { kind: 'import', spec: broken } });
    expect(imported.ok && imported.draft.source).toBe('import');
    expect(imported.ok && imported.validation.errors.map((e) => e.code)).toContain('cycle');

    expect(await createDraft(store, { classId: CLASS, userId: USER, from: { kind: 'import', spec: { hello: 1 } } })).toMatchObject({
      ok: false,
      status: 400,
    });
    const huge = { ...MINI_SPEC, course: 'x'.repeat(600 * 1024) };
    expect(await createDraft(store, { classId: CLASS, userId: USER, from: { kind: 'import', spec: huge } })).toMatchObject({
      ok: false,
      status: 413,
    });
  });

  it('saves with optimistic concurrency', async () => {
    const { store } = memoryStore([published()]);
    const created = await createDraft(store, { classId: CLASS, userId: USER, from: { kind: 'active' } });
    if (!created.ok) throw new Error('setup');
    const next = { ...created.draft.spec, course: 'renamed' };

    const saved = await saveDraft(store, { classId: CLASS, draftId: created.draft.id, spec: next, expectedUpdatedAt: created.draft.updatedAt });
    expect(saved.ok && saved.draft.spec.course).toBe('renamed');

    const stale = await saveDraft(store, { classId: CLASS, draftId: created.draft.id, spec: next, expectedUpdatedAt: created.draft.updatedAt });
    expect(stale).toMatchObject({ ok: false, status: 409 });
    expect(await saveDraft(store, { classId: CLASS, draftId: 'nope', spec: next, expectedUpdatedAt: 't1' })).toMatchObject({ ok: false, status: 404 });
    expect(await saveDraft(store, { classId: CLASS, draftId: created.draft.id, spec: next, expectedUpdatedAt: null })).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it('refuses to publish a draft with errors, listing them', async () => {
    const { store, versions } = memoryStore([published()]);
    const created = await createDraft(store, {
      classId: CLASS,
      userId: USER,
      from: { kind: 'import', spec: { ...MINI_SPEC, course: '', edges: [...MINI_SPEC.edges, { from: 'backprop', to: 'derivatives' }] } },
    });
    if (!created.ok) throw new Error('setup');
    const result = await publishDraft(store, CLASS, created.draft.id);
    expect(result).toMatchObject({ ok: false, status: 422 });
    expect(!result.ok && result.issues?.map((i) => i.code)).toEqual(expect.arrayContaining(['missing_course', 'cycle']));
    expect(versions).toHaveLength(1);
  });

  it('publishes a valid draft as the next active version and then hides the draft', async () => {
    const { store, versions } = memoryStore([published()]);
    const created = await createDraft(store, { classId: CLASS, userId: USER, from: { kind: 'active' } });
    if (!created.ok) throw new Error('setup');

    expect(await publishDraft(store, CLASS, created.draft.id)).toEqual({ ok: true, graphId: 'g2', version: 2 });
    expect(versions.filter((v) => v.isActive).map((v) => v.version)).toEqual([2]);
    expect((await getOverview(store, CLASS)).drafts).toEqual([]);
    expect(await publishDraft(store, CLASS, created.draft.id)).toMatchObject({ ok: false, status: 409 });
    expect(await saveDraft(store, { classId: CLASS, draftId: created.draft.id, spec: MINI_SPEC, expectedUpdatedAt: 'x' })).toMatchObject({
      ok: false,
      status: 409,
    });
  });

  it('summarizes the class: active graph, versions and open drafts', async () => {
    const { store } = memoryStore([published()]);
    await createDraft(store, { classId: CLASS, userId: USER, from: { kind: 'empty', course: 'c' } });
    const overview = await getOverview(store, CLASS);
    expect(overview.active?.version).toBe(1);
    expect(overview.versions).toEqual([{ id: 'g1', version: 1, isActive: true, createdAt: 't0', conceptCount: MINI_SPEC.concepts.length }]);
    expect(overview.drafts).toHaveLength(1);
    expect(overview.drafts[0]).toMatchObject({ conceptCount: 0, source: 'manual', status: 'ready' });
  });

  it('deletes drafts and reports missing ones', async () => {
    const { store } = memoryStore();
    const created = await createDraft(store, { classId: CLASS, userId: USER, from: { kind: 'empty' } });
    if (!created.ok) throw new Error('setup');
    expect(await deleteDraft(store, CLASS, created.draft.id)).toEqual({ ok: true });
    expect(await deleteDraft(store, CLASS, created.draft.id)).toMatchObject({ ok: false, status: 404 });
  });
});

describe('startAiDraft', () => {
  const recordingTrigger = () => {
    const calls: AuthoringTask[] = [];
    return { calls, trigger: async (task: AuthoringTask) => void calls.push(task) };
  };

  it('parses the mode', () => {
    expect(parseAiDraftRequest({ mode: 'new' })).toEqual({ ok: true, mode: 'new' });
    expect(parseAiDraftRequest({ mode: 'extend' })).toEqual({ ok: true, mode: 'extend' });
    expect(parseAiDraftRequest({ mode: 'other' }).ok).toBe(false);
    expect(parseAiDraftRequest(null).ok).toBe(false);
  });

  it('new: inserts an empty generating AI draft and starts the job', async () => {
    const { store, drafts } = memoryStore();
    const { calls, trigger } = recordingTrigger();
    const result = await startAiDraft(store, trigger, { classId: CLASS, userId: USER, mode: 'new', course: 'Deep Learning' });
    if (!result.ok) throw new Error(result.error);
    expect(result.draft).toMatchObject({ source: 'ai', status: 'generating', baseGraphId: null, provenance: { mode: 'new' } });
    expect(result.draft.spec.course).toBe('Deep Learning');
    expect(result.draft.spec.concepts).toEqual([]);
    expect(calls).toEqual([{ task: 'draft_graph', draft_id: result.draft.id, class_id: CLASS, mode: 'new' }]);
    expect(drafts.get(result.draft.id)?.status).toBe('generating');
  });

  it('extend: starts from the published graph and refuses without one', async () => {
    const { store } = memoryStore([published()]);
    const { trigger } = recordingTrigger();
    const result = await startAiDraft(store, trigger, { classId: CLASS, userId: USER, mode: 'extend', course: 'x' });
    if (!result.ok) throw new Error(result.error);
    expect(result.draft.baseGraphId).toBe('g1');
    expect(result.draft.spec.concepts.map((c) => c.id)).toEqual(MINI_SPEC.concepts.map((c) => c.id));

    const empty = memoryStore();
    expect(await startAiDraft(empty.store, trigger, { classId: CLASS, userId: USER, mode: 'extend', course: 'x' })).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(empty.drafts.size).toBe(0);
  });

  it('marks the draft failed and returns the trigger status when the job cannot start', async () => {
    const { store, drafts } = memoryStore();
    const failing = async () => {
      throw new AuthoringTriggerError('AI authoring is not configured', 503);
    };
    const result = await startAiDraft(store, failing, { classId: CLASS, userId: USER, mode: 'new', course: 'c' });
    expect(result).toMatchObject({ ok: false, status: 503 });
    expect([...drafts.values()][0]).toMatchObject({ status: 'failed', errorMessage: 'AI authoring is not configured' });
  });
});
