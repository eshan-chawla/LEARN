'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ConceptDagView } from '@/components/ConceptDagView';
import { ConceptForm } from '@/components/graph-editor/ConceptForm';
import { ConceptList } from '@/components/graph-editor/ConceptList';
import { PublishDialog } from '@/components/graph-editor/PublishDialog';
import { AuthoringApiError, downloadJson, type useAuthoringApi } from '@/components/graph-editor/useAuthoringApi';
import { addConcept } from '@/lib/graph-authoring/edit';
import { edgeKey, formatSources, LOW_CONFIDENCE, parseProvenance } from '@/lib/graph-authoring/provenance';
import type { DraftRow } from '@/lib/graph-authoring/service';
import { diffGraphs } from '@/lib/tutor/graph-diff';
import { validateGraphSpec, type GraphIssue } from '@/lib/tutor/graph-validate';
import type { ConceptGraphSpec } from '@/lib/tutor/types';

interface GraphEditorProps {
  draft: DraftRow;
  /** The class's published graph, for locked ids and the publish diff. */
  activeSpec: ConceptGraphSpec | null;
  api: ReturnType<typeof useAuthoringApi>;
  onSaved: (draft: DraftRow) => void;
  onPublished: (version: number) => void;
  onClose: () => void;
}

type SaveState = 'saved' | 'unsaved' | 'saving' | 'error';

/** Edits one draft: concept list, concept form, live preview, validation, save and publish. */
export function GraphEditor({ draft, activeSpec, api, onSaved, onPublished, onClose }: GraphEditorProps) {
  const [spec, setSpec] = useState<ConceptGraphSpec>(draft.spec);
  const [savedJson, setSavedJson] = useState(() => JSON.stringify(draft.spec));
  const [updatedAt, setUpdatedAt] = useState(draft.updatedAt);
  const [selectedId, setSelectedId] = useState<string | null>(draft.spec.concepts[0]?.id ?? null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [error, setError] = useState<string | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);

  const dirty = JSON.stringify(spec) !== savedJson;
  const validation = useMemo(() => validateGraphSpec(spec), [spec]);
  const lockedIds = useMemo(() => new Set(activeSpec?.concepts.map((c) => c.id) ?? []), [activeSpec]);
  const names = useMemo(() => new Map(spec.concepts.map((c) => [c.id, c.name || c.id])), [spec]);
  const byConcept = useMemo(() => {
    const group = (issues: GraphIssue[]) => {
      const map = new Map<string, GraphIssue[]>();
      for (const issue of issues) if (issue.conceptId) map.set(issue.conceptId, [...(map.get(issue.conceptId) ?? []), issue]);
      return map;
    };
    return { errors: group(validation.errors), warnings: group(validation.warnings) };
  }, [validation]);
  const graphErrors = validation.errors.filter((issue) => !issue.conceptId);
  const provenance = useMemo(() => (draft.source === 'ai' ? parseProvenance(draft.provenance) : null), [draft.source, draft.provenance]);
  const edgeInfo = useCallback((from: string, to: string) => provenance?.edges.get(edgeKey(from, to)) ?? null, [provenance]);
  const isAiNew = (id: string) => Boolean(provenance && provenance.concepts.get(id)?.isNew && !lockedIds.has(id));

  const change = useCallback((next: ConceptGraphSpec, selectId?: string | null) => {
    setSpec(next);
    setSaveState('unsaved');
    if (selectId !== undefined) setSelectedId(selectId ?? next.concepts[0]?.id ?? null);
  }, []);

  const save = useCallback(async (): Promise<boolean> => {
    setSaveState('saving');
    setError(null);
    try {
      const payload = await api<{ draft: DraftRow }>('PUT', `/drafts/${draft.id}`, { spec, expectedUpdatedAt: updatedAt });
      setUpdatedAt(payload.draft.updatedAt);
      setSavedJson(JSON.stringify(spec));
      setSaveState('saved');
      onSaved(payload.draft);
      return true;
    } catch (err) {
      setSaveState('error');
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }
  }, [api, draft.id, onSaved, spec, updatedAt]);

  // Cmd/Ctrl+S saves; leaving with unsaved changes asks first.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (dirty) void save();
      }
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [dirty, save]);

  async function openPublish() {
    if (dirty && !(await save())) return;
    setPublishError(null);
    setPublishOpen(true);
  }

  async function publish() {
    setPublishing(true);
    setPublishError(null);
    try {
      const payload = await api<{ version: number }>('POST', `/drafts/${draft.id}/publish`);
      setPublishOpen(false);
      onPublished(payload.version);
    } catch (err) {
      const issues = err instanceof AuthoringApiError ? err.issues : [];
      setPublishError(
        `${err instanceof Error ? err.message : String(err)}${issues.length ? ` ${issues.slice(0, 3).map((i) => i.message).join(' ')}` : ''}`
      );
    } finally {
      setPublishing(false);
    }
  }

  function close() {
    if (dirty && !window.confirm('Leave without saving? Your unsaved changes will be lost.')) return;
    onClose();
  }

  const errorIds = new Set(byConcept.errors.keys());
  const warningIds = new Set(byConcept.warnings.keys());

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-stone-200 bg-white/80 p-3">
        <button type="button" onClick={close} className="rounded-lg px-2.5 py-1.5 text-sm text-stone-600 hover:bg-stone-100">
          ← Drafts
        </button>
        <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
          <span className="shrink-0 text-xs font-semibold uppercase tracking-wide text-stone-500">Course</span>
          <input
            value={spec.course}
            onChange={(event) => change({ ...spec, course: event.target.value })}
            placeholder="Course name"
            className="min-w-0 flex-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm focus:border-sky-600 focus:outline-none"
          />
        </label>
        <span className={`text-xs ${saveState === 'error' ? 'text-rose-700' : 'text-stone-500'}`} aria-live="polite">
          {saveState === 'saving' ? 'Saving…' : dirty ? 'Unsaved changes' : saveState === 'error' ? 'Save failed' : 'All changes saved'}
        </span>
        <button
          type="button"
          onClick={() => downloadJson(`${spec.course || 'concept-graph'}.json`, spec)}
          className="rounded-lg px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-100"
        >
          Export JSON
        </button>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!dirty || saveState === 'saving'}
          className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-900 disabled:opacity-40"
        >
          Save
        </button>
        <button
          type="button"
          onClick={() => void openPublish()}
          disabled={validation.errors.length > 0 || saveState === 'saving'}
          title={validation.errors.length > 0 ? 'Fix the errors before publishing' : undefined}
          className="rounded-lg bg-sky-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-40"
        >
          Publish
        </button>
      </div>

      {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">{error}</p>}

      {provenance && <AiReviewPanel provenance={provenance} spec={spec} isNew={isAiNew} onSelect={setSelectedId} />}

      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="lg:h-[36rem]">
          <ConceptList
            spec={spec}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onAdd={(name) => {
              const { spec: next, id } = addConcept(spec, name);
              change(next, id);
            }}
            errorIds={errorIds}
            warningIds={warningIds}
          />
        </div>
        <div className="min-w-0 lg:h-[36rem] lg:overflow-y-auto">
          {selectedId && spec.concepts.some((c) => c.id === selectedId) ? (
            <ConceptForm
              key={selectedId}
              spec={spec}
              conceptId={selectedId}
              idLocked={lockedIds.has(selectedId)}
              errors={byConcept.errors.get(selectedId) ?? []}
              warnings={byConcept.warnings.get(selectedId) ?? []}
              onChange={change}
              onSelect={setSelectedId}
              aiSources={provenance ? formatSources(provenance.concepts.get(selectedId)?.sources ?? []) || null : null}
              aiIsNew={isAiNew(selectedId)}
              edgeInfo={provenance ? edgeInfo : undefined}
            />
          ) : (
            <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-500">
              {spec.concepts.length === 0 ? 'Add your first concept on the left.' : 'Select a concept to edit it.'}
            </div>
          )}
        </div>
      </div>

      <section className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Preview</h3>
          <p className="text-xs text-stone-500">
            {validation.errors.length} error{validation.errors.length === 1 ? '' : 's'} · {validation.warnings.length} warning
            {validation.warnings.length === 1 ? '' : 's'} · click a concept to edit it
          </p>
        </div>
        {graphErrors.length > 0 && (
          <ul className="space-y-1 rounded-xl bg-rose-50 p-3 text-xs text-rose-800 ring-1 ring-rose-200">
            {graphErrors.map((issue, index) => (
              <li key={index}>{issue.message}</li>
            ))}
          </ul>
        )}
        <ConceptDagView
          spec={spec}
          ariaLabel="Concept graph preview"
          emptyMessage="The graph is empty."
          onNodeClick={setSelectedId}
          edgeDashed={provenance ? (edge) => {
            const info = edgeInfo(edge.from, edge.to);
            return Boolean(info?.isNew && info.confidence < LOW_CONFIDENCE);
          } : undefined}
          appearance={(id) => {
            const selected = id === selectedId;
            const hasError = errorIds.has(id);
            const hasWarning = warningIds.has(id);
            return {
              fill: selected ? '#e0f2fe' : isAiNew(id) ? '#f5f3ff' : '#f8fafc',
              stroke: selected ? '#0284c7' : hasError ? '#e11d48' : hasWarning ? '#d97706' : '#94a3b8',
              strokeWidth: selected ? 3 : hasError ? 2 : 1.2,
              title: `${names.get(id) ?? id}${hasError ? ' — has errors' : hasWarning ? ' — has warnings' : ''}`,
            };
          }}
        />
      </section>

      {publishOpen && (
        <PublishDialog
          diff={diffGraphs(activeSpec, spec)}
          names={new Map([...(activeSpec?.concepts ?? []).map((c) => [c.id, c.name] as const), ...names])}
          hasPublishedGraph={activeSpec !== null}
          publishing={publishing}
          error={publishError}
          onConfirm={() => void publish()}
          onCancel={() => setPublishOpen(false)}
        />
      )}
    </div>
  );
}

interface AiReviewPanelProps {
  provenance: ReturnType<typeof parseProvenance>;
  spec: ConceptGraphSpec;
  isNew: (conceptId: string) => boolean;
  onSelect: (conceptId: string) => void;
}

/** Summary of an AI draft for review: what it read, what it suggests, and what validation dropped. */
function AiReviewPanel({ provenance, spec, isNew, onSelect }: AiReviewPanelProps) {
  const newConcepts = spec.concepts.filter((c) => isNew(c.id));
  const suggested = spec.edges
    .map((e) => ({ ...e, info: provenance.edges.get(edgeKey(e.from, e.to)) }))
    .filter((e) => e.info?.isNew);
  const weak = suggested.filter((e) => e.info!.confidence < LOW_CONFIDENCE);
  const names = new Map(spec.concepts.map((c) => [c.id, c.name || c.id]));
  return (
    <section className="space-y-2 rounded-2xl border border-violet-200 bg-violet-50/60 p-4 text-sm text-violet-950">
      <p>
        <span className="font-semibold">AI draft</span>
        {provenance.mode === 'extend' ? ' extending the published graph' : ''} · read {provenance.lectures.length} lecture
        {provenance.lectures.length === 1 ? '' : 's'} · {newConcepts.length} suggested concept{newConcepts.length === 1 ? '' : 's'} ·{' '}
        {suggested.length} suggested prerequisite{suggested.length === 1 ? '' : 's'}
        {weak.length > 0 ? ` (${weak.length} low-confidence, dashed)` : ''}.
      </p>
      <p className="text-xs text-violet-800">
        Nothing reaches students until you publish. Check each suggested concept (violet) and prerequisite, delete what is wrong, and fix the
        warnings below.
      </p>
      {weak.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer select-none font-medium">Low-confidence prerequisites ({weak.length})</summary>
          <ul className="mt-1 space-y-0.5 pl-4">
            {weak.map((e) => (
              <li key={`${e.from}->${e.to}`}>
                <button type="button" className="hover:underline" onClick={() => onSelect(e.to)}>
                  {names.get(e.from)} → {names.get(e.to)}
                </button>{' '}
                <span className="opacity-70">
                  ({Math.round(e.info!.confidence * 100)}%{e.info!.reason ? `: ${e.info!.reason}` : ''})
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {provenance.dropped.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer select-none font-medium">Dropped by validation ({provenance.dropped.length})</summary>
          <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto pl-4">
            {provenance.dropped.map((d, i) => (
              <li key={i}>
                <span className="font-medium">{d.kind}</span> {d.detail}
                {d.reason ? <span className="opacity-70"> — {d.reason}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
