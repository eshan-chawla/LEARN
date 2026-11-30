import type { SupabaseClient } from '@supabase/supabase-js';
import {
  PublishRejectedError,
  type DraftRow,
  type GraphAuthoringStore,
  type GraphVersionRow,
} from '@/lib/graph-authoring/service';
import type { ConceptGraphSpec } from '@/lib/tutor/types';

/**
 * GraphAuthoringStore on the tables from supabase/07_GRAPH_AUTHORING.sql. Pass a client created
 * with the user's access token: RLS limits drafts to class editors and publish_concept_graph()
 * runs as the caller.
 */
type DraftRecord = {
  id: string;
  class_id: string;
  base_graph_id: string | null;
  source: DraftRow['source'];
  status: DraftRow['status'];
  error_message: string | null;
  spec: ConceptGraphSpec;
  provenance: Record<string, unknown> | null;
  published_graph_id: string | null;
  created_at: string;
  updated_at: string;
};

const DRAFT_COLUMNS =
  'id, class_id, base_graph_id, source, status, error_message, spec, provenance, published_graph_id, created_at, updated_at';

export function toDraftRow(record: DraftRecord): DraftRow {
  return {
    id: record.id,
    classId: record.class_id,
    baseGraphId: record.base_graph_id,
    source: record.source,
    status: record.status,
    errorMessage: record.error_message,
    spec: record.spec,
    provenance: record.provenance ?? {},
    publishedGraphId: record.published_graph_id,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
  };
}

/** Maps the RPC's SQLSTATEs (see publish_concept_graph) to HTTP-ish refusals. */
function publishError(error: { code?: string; message: string }): Error {
  if (error.code === 'P0002') return new PublishRejectedError('Draft not found.', 404);
  if (error.code === '42501') return new PublishRejectedError(error.message, 403);
  if (error.code === '22023') return new PublishRejectedError(error.message, 409);
  return new Error(error.message);
}

export function createSupabaseAuthoringStore(client: SupabaseClient): GraphAuthoringStore {
  async function getDraft(classId: string, draftId: string): Promise<DraftRow | null> {
    const { data, error } = await client
      .from('concept_graph_drafts')
      .select(DRAFT_COLUMNS)
      .eq('class_id', classId)
      .eq('id', draftId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toDraftRow(data as DraftRecord) : null;
  }

  return {
    async listVersions(classId) {
      const { data, error } = await client
        .from('concept_graphs')
        .select('id, version, is_active, created_at, spec')
        .eq('class_id', classId)
        .order('version', { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []).map(
        (row): GraphVersionRow => ({
          id: row.id,
          version: row.version,
          isActive: row.is_active,
          createdAt: row.created_at,
          spec: row.spec as ConceptGraphSpec,
        })
      );
    },

    async listDrafts(classId) {
      const { data, error } = await client
        .from('concept_graph_drafts')
        .select(DRAFT_COLUMNS)
        .eq('class_id', classId)
        .neq('status', 'published')
        .order('updated_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []).map((row) => toDraftRow(row as DraftRecord));
    },

    getDraft,

    async insertDraft(draft) {
      const { data, error } = await client
        .from('concept_graph_drafts')
        .insert({
          class_id: draft.classId,
          base_graph_id: draft.baseGraphId,
          source: draft.source,
          status: draft.status,
          spec: draft.spec,
          provenance: draft.provenance,
          created_by: draft.createdBy,
        })
        .select(DRAFT_COLUMNS)
        .single();
      if (error) throw new Error(error.message);
      return toDraftRow(data as DraftRecord);
    },

    async updateDraftSpec(classId, draftId, spec, expectedUpdatedAt) {
      const { data, error } = await client
        .from('concept_graph_drafts')
        .update({ spec, updated_at: new Date().toISOString() })
        .eq('class_id', classId)
        .eq('id', draftId)
        .eq('updated_at', expectedUpdatedAt)
        .select(DRAFT_COLUMNS);
      if (error) throw new Error(error.message);
      if (Array.isArray(data) && data.length > 0) return toDraftRow(data[0] as DraftRecord);
      // Nothing matched: either the draft is gone or someone saved since we loaded it.
      return (await getDraft(classId, draftId)) ? 'conflict' : null;
    },

    async deleteDraft(classId, draftId) {
      const { data, error } = await client
        .from('concept_graph_drafts')
        .delete()
        .eq('class_id', classId)
        .eq('id', draftId)
        .select('id');
      if (error) throw new Error(error.message);
      return Array.isArray(data) && data.length > 0;
    },

    async failDraft(classId, draftId, message) {
      const { error } = await client
        .from('concept_graph_drafts')
        .update({ status: 'failed', error_message: message.slice(0, 500), updated_at: new Date().toISOString() })
        .eq('class_id', classId)
        .eq('id', draftId)
        .eq('status', 'generating');
      if (error) throw new Error(error.message);
    },

    async publishDraft(draftId) {
      const { data, error } = await client.rpc('publish_concept_graph', { p_draft_id: draftId });
      if (error) throw publishError(error);
      const row = Array.isArray(data) ? data[0] : data;
      if (!row?.graph_id) throw new Error('Publish returned no graph');
      return { graphId: row.graph_id as string, version: row.version as number };
    },
  };
}
