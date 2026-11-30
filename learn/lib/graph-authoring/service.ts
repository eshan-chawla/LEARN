import { ConceptGraph } from '@/lib/tutor/concept-graph';
import { validateGraphSpec, type GraphIssue, type GraphValidation } from '@/lib/tutor/graph-validate';
import type { ConceptGraphSpec } from '@/lib/tutor/types';
import { emptySpec } from '@/lib/graph-authoring/edit';
import { AuthoringTriggerError, type AuthoringTrigger } from '@/lib/graph-authoring/modal-authoring';

/**
 * Instructor graph authoring: drafts, saves, and publishes. Storage is behind GraphAuthoringStore
 * (Supabase in the app, in-memory in tests); every caller must already have checked that the
 * user is a class editor (requireClassRole), and RLS enforces it again in the database.
 */
export type DraftSource = 'manual' | 'ai' | 'import';
export type DraftStatus = 'generating' | 'ready' | 'failed' | 'published';

export interface DraftRow {
  id: string;
  classId: string;
  baseGraphId: string | null;
  source: DraftSource;
  status: DraftStatus;
  errorMessage: string | null;
  spec: ConceptGraphSpec;
  provenance: Record<string, unknown>;
  publishedGraphId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GraphVersionRow {
  id: string;
  version: number;
  isActive: boolean;
  createdAt: string;
  spec: ConceptGraphSpec;
}

export interface NewDraft {
  classId: string;
  baseGraphId: string | null;
  source: DraftSource;
  status: DraftStatus;
  spec: ConceptGraphSpec;
  provenance: Record<string, unknown>;
  createdBy: string;
}

export class PublishRejectedError extends Error {
  constructor(
    message: string,
    readonly status: 403 | 404 | 409
  ) {
    super(message);
  }
}

export interface GraphAuthoringStore {
  /** All published versions for the class, newest first. */
  listVersions(classId: string): Promise<GraphVersionRow[]>;
  /** Drafts that have not been published yet, most recently edited first. */
  listDrafts(classId: string): Promise<DraftRow[]>;
  getDraft(classId: string, draftId: string): Promise<DraftRow | null>;
  insertDraft(draft: NewDraft): Promise<DraftRow>;
  /** Replaces the spec if the row is unchanged since expectedUpdatedAt. */
  updateDraftSpec(classId: string, draftId: string, spec: ConceptGraphSpec, expectedUpdatedAt: string): Promise<DraftRow | 'conflict' | null>;
  deleteDraft(classId: string, draftId: string): Promise<boolean>;
  /** Marks a still-generating draft as failed (e.g. the AI job could not be started). */
  failDraft(classId: string, draftId: string, message: string): Promise<void>;
  /** Atomic publish (publish_concept_graph RPC). Throws PublishRejectedError on a refusal. */
  publishDraft(draftId: string): Promise<{ graphId: string; version: number }>;
}

export type ServiceResult<T> =
  | ({ ok: true } & T)
  | { ok: false; status: 400 | 404 | 409 | 413 | 422 | 403 | 502 | 503; error: string; issues?: GraphIssue[] };

/** Largest spec we accept (serialized). The 31-concept course graph is ~25 KB. */
export const MAX_SPEC_BYTES = 512 * 1024;

export interface DraftSummary {
  id: string;
  source: DraftSource;
  status: DraftStatus;
  errorMessage: string | null;
  baseGraphId: string | null;
  conceptCount: number;
  updatedAt: string;
  createdAt: string;
}

export interface GraphOverview {
  active: { id: string; version: number; createdAt: string; spec: ConceptGraphSpec } | null;
  versions: Array<{ id: string; version: number; isActive: boolean; createdAt: string; conceptCount: number }>;
  drafts: DraftSummary[];
}

export function summarizeDraft(draft: DraftRow): DraftSummary {
  return {
    id: draft.id,
    source: draft.source,
    status: draft.status,
    errorMessage: draft.errorMessage,
    baseGraphId: draft.baseGraphId,
    conceptCount: Array.isArray(draft.spec?.concepts) ? draft.spec.concepts.length : 0,
    updatedAt: draft.updatedAt,
    createdAt: draft.createdAt,
  };
}

export async function getOverview(store: GraphAuthoringStore, classId: string): Promise<GraphOverview> {
  const [versions, drafts] = await Promise.all([store.listVersions(classId), store.listDrafts(classId)]);
  const active = versions.find((v) => v.isActive) ?? null;
  return {
    active: active ? { id: active.id, version: active.version, createdAt: active.createdAt, spec: active.spec } : null,
    versions: versions.map((v) => ({
      id: v.id,
      version: v.version,
      isActive: v.isActive,
      createdAt: v.createdAt,
      conceptCount: Array.isArray(v.spec?.concepts) ? v.spec.concepts.length : 0,
    })),
    drafts: drafts.map(summarizeDraft),
  };
}

/** Rejects payloads that are not graph-shaped or too large; content errors are fine in a draft. */
function checkStorableSpec(spec: unknown): ServiceResult<{ spec: ConceptGraphSpec }> {
  const size = JSON.stringify(spec ?? null).length;
  if (size > MAX_SPEC_BYTES) return { ok: false, status: 413, error: 'This graph is too large to save.' };
  const structural = validateGraphSpec(spec).errors.filter((issue) => issue.code === 'invalid_spec');
  if (structural.length > 0) return { ok: false, status: 400, error: structural[0].message, issues: structural };
  return { ok: true, spec: spec as ConceptGraphSpec };
}

export type CreateDraftFrom =
  | { kind: 'active' }
  | { kind: 'empty'; course?: string }
  | { kind: 'version'; graphId: string }
  | { kind: 'import'; spec: unknown };

/** Body of POST .../drafts: { from: 'active' | 'empty' | 'version' | 'import', course?, graphId?, spec? }. */
export function parseCreateDraftRequest(body: unknown): { ok: true; from: CreateDraftFrom } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Request body must be a JSON object' };
  const { from, course, graphId, spec } = body as Record<string, unknown>;
  switch (from) {
    case 'active':
      return { ok: true, from: { kind: 'active' } };
    case 'empty':
      return { ok: true, from: { kind: 'empty', course: typeof course === 'string' ? course : undefined } };
    case 'version':
      return typeof graphId === 'string' && graphId
        ? { ok: true, from: { kind: 'version', graphId } }
        : { ok: false, error: 'graphId is required to start from a version' };
    case 'import':
      return spec === undefined ? { ok: false, error: 'spec is required to import a graph' } : { ok: true, from: { kind: 'import', spec } };
    default:
      return { ok: false, error: 'from must be one of: active, empty, version, import' };
  }
}

export async function createDraft(
  store: GraphAuthoringStore,
  args: { classId: string; userId: string; from: CreateDraftFrom }
): Promise<ServiceResult<{ draft: DraftRow; validation: GraphValidation }>> {
  const { classId, userId, from } = args;
  let spec: ConceptGraphSpec;
  let baseGraphId: string | null = null;
  let source: DraftSource = 'manual';

  if (from.kind === 'empty') {
    spec = emptySpec(from.course?.trim() ?? '');
  } else if (from.kind === 'import') {
    const checked = checkStorableSpec(from.spec);
    if (!checked.ok) return checked;
    spec = checked.spec;
    source = 'import';
  } else {
    const versions = await store.listVersions(classId);
    const base = from.kind === 'active' ? versions.find((v) => v.isActive) : versions.find((v) => v.id === from.graphId);
    if (!base) {
      return { ok: false, status: 404, error: from.kind === 'active' ? 'This class has no published graph yet.' : 'That version does not exist.' };
    }
    spec = structuredClone(base.spec);
    baseGraphId = base.id;
  }

  const draft = await store.insertDraft({ classId, baseGraphId, source, status: 'ready', spec, provenance: {}, createdBy: userId });
  return { ok: true, draft, validation: validateGraphSpec(draft.spec) };
}

export async function getDraft(
  store: GraphAuthoringStore,
  classId: string,
  draftId: string
): Promise<ServiceResult<{ draft: DraftRow; validation: GraphValidation }>> {
  const draft = await store.getDraft(classId, draftId);
  if (!draft) return { ok: false, status: 404, error: 'Draft not found.' };
  return { ok: true, draft, validation: validateGraphSpec(draft.spec) };
}

export async function saveDraft(
  store: GraphAuthoringStore,
  args: { classId: string; draftId: string; spec: unknown; expectedUpdatedAt: unknown }
): Promise<ServiceResult<{ draft: DraftRow; validation: GraphValidation }>> {
  if (typeof args.expectedUpdatedAt !== 'string' || !args.expectedUpdatedAt) {
    return { ok: false, status: 400, error: 'expectedUpdatedAt is required.' };
  }
  const checked = checkStorableSpec(args.spec);
  if (!checked.ok) return checked;

  const current = await store.getDraft(args.classId, args.draftId);
  if (!current) return { ok: false, status: 404, error: 'Draft not found.' };
  if (current.status !== 'ready') {
    return { ok: false, status: 409, error: current.status === 'published' ? 'This draft was already published.' : 'This draft is not editable yet.' };
  }

  const updated = await store.updateDraftSpec(args.classId, args.draftId, checked.spec, args.expectedUpdatedAt);
  if (updated === null) return { ok: false, status: 404, error: 'Draft not found.' };
  if (updated === 'conflict') {
    return { ok: false, status: 409, error: 'This draft changed in another tab or by another editor. Reload it to continue.' };
  }
  return { ok: true, draft: updated, validation: validateGraphSpec(updated.spec) };
}

export async function deleteDraft(store: GraphAuthoringStore, classId: string, draftId: string): Promise<ServiceResult<object>> {
  return (await store.deleteDraft(classId, draftId)) ? { ok: true } : { ok: false, status: 404, error: 'Draft not found.' };
}

export async function publishDraft(
  store: GraphAuthoringStore,
  classId: string,
  draftId: string
): Promise<ServiceResult<{ graphId: string; version: number }>> {
  const draft = await store.getDraft(classId, draftId);
  if (!draft) return { ok: false, status: 404, error: 'Draft not found.' };
  if (draft.status !== 'ready') return { ok: false, status: 409, error: 'Only a ready draft can be published.' };

  const { errors } = validateGraphSpec(draft.spec);
  if (errors.length > 0) {
    return { ok: false, status: 422, error: `Fix ${errors.length} problem${errors.length === 1 ? '' : 's'} before publishing.`, issues: errors };
  }
  try {
    new ConceptGraph(draft.spec); // the runtime's own validation, the final gate
  } catch (error) {
    return { ok: false, status: 422, error: error instanceof Error ? error.message : String(error) };
  }

  try {
    const published = await store.publishDraft(draftId);
    return { ok: true, ...published };
  } catch (error) {
    if (error instanceof PublishRejectedError) return { ok: false, status: error.status, error: error.message };
    throw error;
  }
}

export type AiDraftMode = 'new' | 'extend';

export function parseAiDraftRequest(body: unknown): { ok: true; mode: AiDraftMode } | { ok: false; error: string } {
  const mode = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>).mode : undefined;
  return mode === 'new' || mode === 'extend' ? { ok: true, mode } : { ok: false, error: 'mode must be "new" or "extend"' };
}

/**
 * Starts an AI draft from the class's processed lecture PDFs. The draft is created as
 * 'generating' (not editable, not publishable) and the Modal job fills it in and marks it ready
 * or failed. 'extend' starts from the published graph and keeps every existing concept id, so
 * learner data and the research evaluation stay valid; 'new' starts from an empty graph.
 */
export async function startAiDraft(
  store: GraphAuthoringStore,
  trigger: AuthoringTrigger,
  args: { classId: string; userId: string; mode: AiDraftMode; course: string }
): Promise<ServiceResult<{ draft: DraftRow }>> {
  let spec: ConceptGraphSpec;
  let baseGraphId: string | null = null;
  if (args.mode === 'extend') {
    const active = (await store.listVersions(args.classId)).find((v) => v.isActive);
    if (!active) return { ok: false, status: 409, error: 'There is no published graph to extend. Draft a new graph instead.' };
    spec = structuredClone(active.spec);
    baseGraphId = active.id;
  } else {
    spec = emptySpec(args.course.trim());
  }

  const draft = await store.insertDraft({
    classId: args.classId,
    baseGraphId,
    source: 'ai',
    status: 'generating',
    spec,
    provenance: { mode: args.mode },
    createdBy: args.userId,
  });

  try {
    await trigger({ task: 'draft_graph', draft_id: draft.id, class_id: args.classId, mode: args.mode });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await store.failDraft(args.classId, draft.id, message).catch(() => undefined);
    if (error instanceof AuthoringTriggerError) return { ok: false, status: error.status, error: message };
    throw error;
  }
  return { ok: true, draft };
}
