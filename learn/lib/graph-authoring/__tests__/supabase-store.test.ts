import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { PublishRejectedError } from '@/lib/graph-authoring/service';
import { createSupabaseAuthoringStore } from '@/lib/graph-authoring/supabase-store';

type Result = { data: unknown; error: { code?: string; message: string } | null };

/** Records the query chain; each awaited chain resolves with the next canned result. */
function fakeClient(results: Result[]) {
  const calls: Array<[string, ...unknown[]]> = [];
  const queue = [...results];
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'insert', 'update', 'delete', 'eq', 'neq', 'order', 'maybeSingle', 'single']) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.then = (resolve: (value: Result) => unknown) => resolve(queue.shift() ?? { data: null, error: null });
  const client = {
    from: (table: string) => {
      calls.push(['from', table]);
      return builder;
    },
    rpc: async (fn: string, args: unknown) => {
      calls.push(['rpc', fn, args]);
      return queue.shift() ?? { data: null, error: null };
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const RECORD = {
  id: 'd1', class_id: 'c', base_graph_id: null, source: 'manual', status: 'ready', error_message: null,
  spec: { concepts: [], edges: [] }, provenance: null, published_graph_id: null, created_at: 't0', updated_at: 't1',
};

describe('createSupabaseAuthoringStore', () => {
  it('lists unpublished drafts for the class, newest first, mapping columns', async () => {
    const { client, calls } = fakeClient([{ data: [RECORD], error: null }]);
    const drafts = await createSupabaseAuthoringStore(client).listDrafts('c');
    expect(drafts[0]).toMatchObject({ id: 'd1', classId: 'c', provenance: {}, updatedAt: 't1' });
    expect(calls).toContainEqual(['from', 'concept_graph_drafts']);
    expect(calls).toContainEqual(['neq', 'status', 'published']);
    expect(calls).toContainEqual(['order', 'updated_at', { ascending: false }]);
  });

  it('updates only an unchanged draft and tells conflict apart from not found', async () => {
    const conflict = fakeClient([{ data: [], error: null }, { data: RECORD, error: null }]);
    expect(await createSupabaseAuthoringStore(conflict.client).updateDraftSpec('c', 'd1', RECORD.spec as never, 't1')).toBe('conflict');
    expect(conflict.calls).toContainEqual(['eq', 'updated_at', 't1']);

    const missing = fakeClient([{ data: [], error: null }, { data: null, error: null }]);
    expect(await createSupabaseAuthoringStore(missing.client).updateDraftSpec('c', 'd1', RECORD.spec as never, 't1')).toBeNull();

    const ok = fakeClient([{ data: [{ ...RECORD, updated_at: 't2' }], error: null }]);
    expect(await createSupabaseAuthoringStore(ok.client).updateDraftSpec('c', 'd1', RECORD.spec as never, 't1')).toMatchObject({ updatedAt: 't2' });
  });

  it('publishes through the RPC and maps its refusals', async () => {
    const ok = fakeClient([{ data: [{ graph_id: 'g9', version: 9 }], error: null }]);
    expect(await createSupabaseAuthoringStore(ok.client).publishDraft('d1')).toEqual({ graphId: 'g9', version: 9 });
    expect(ok.calls).toContainEqual(['rpc', 'publish_concept_graph', { p_draft_id: 'd1' }]);

    const refused = fakeClient([{ data: null, error: { code: '22023', message: 'Only a ready draft can be published' } }]);
    const error = await createSupabaseAuthoringStore(refused.client).publishDraft('d1').catch((e) => e);
    expect(error).toBeInstanceOf(PublishRejectedError);
    expect(error.status).toBe(409);

    const broken = fakeClient([{ data: null, error: { code: 'XX000', message: 'boom' } }]);
    await expect(createSupabaseAuthoringStore(broken.client).publishDraft('d1')).rejects.toThrow('boom');
  });

  it('reports whether a delete removed a row', async () => {
    const { client } = fakeClient([{ data: [{ id: 'd1' }], error: null }, { data: [], error: null }]);
    const store = createSupabaseAuthoringStore(client);
    expect(await store.deleteDraft('c', 'd1')).toBe(true);
    expect(await store.deleteDraft('c', 'd1')).toBe(false);
  });
});
