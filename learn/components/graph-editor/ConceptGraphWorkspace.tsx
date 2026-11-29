'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ConceptDagView } from '@/components/ConceptDagView';
import { GraphEditor } from '@/components/graph-editor/GraphEditor';
import { downloadJson, useAuthoringApi } from '@/components/graph-editor/useAuthoringApi';
import type { DraftRow, GraphOverview } from '@/lib/graph-authoring/service';

interface ConceptGraphWorkspaceProps {
  classId: string;
  className: string;
  getAccessToken: () => Promise<string | null>;
}

const SOURCE_LABEL: Record<DraftRow['source'], string> = { manual: 'Manual', ai: 'AI draft', import: 'Imported' };

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * Instructor home for a class's concept graph: the published graph, version history, open
 * drafts, and the editor for the draft being worked on.
 */
export function ConceptGraphWorkspace({ classId, className, getAccessToken }: ConceptGraphWorkspaceProps) {
  const api = useAuthoringApi(classId, getAccessToken);
  const [overview, setOverview] = useState<GraphOverview | null>(null);
  const [openDraft, setOpenDraft] = useState<DraftRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      setOverview(await api<GraphOverview>('GET'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const createDraft = (body: Record<string, unknown>) =>
    run(async () => {
      const payload = await api<{ draft: DraftRow }>('POST', '/drafts', body);
      setOpenDraft(payload.draft);
      await refresh();
    });

  const openExisting = (draftId: string) =>
    run(async () => {
      const payload = await api<{ draft: DraftRow }>('GET', `/drafts/${draftId}`);
      setOpenDraft(payload.draft);
    });

  const removeDraft = (draftId: string) => {
    if (!window.confirm('Delete this draft? This cannot be undone.')) return;
    void run(async () => {
      await api('DELETE', `/drafts/${draftId}`);
      await refresh();
    });
  };

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    let spec: unknown;
    try {
      spec = JSON.parse(await file.text());
    } catch {
      setError(`${file.name} is not valid JSON.`);
      return;
    }
    await createDraft({ from: 'import', spec });
  }

  if (loading) return <p className="text-sm text-stone-600">Loading concept graph…</p>;

  if (openDraft) {
    return (
      <GraphEditor
        key={openDraft.id}
        draft={openDraft}
        activeSpec={overview?.active?.spec ?? null}
        api={api}
        onSaved={() => void refresh()}
        onClose={() => {
          setOpenDraft(null);
          void refresh();
        }}
        onPublished={(version) => {
          setOpenDraft(null);
          setNotice(`Published version ${version}. Students now see the updated graph.`);
          void refresh();
        }}
      />
    );
  }

  const active = overview?.active ?? null;
  const drafts = overview?.drafts ?? [];
  const versions = overview?.versions ?? [];

  return (
    <div className="space-y-6">
      {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">{error}</p>}
      {notice && <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-200">{notice}</p>}

      <section className="rounded-[24px] border border-stone-200 bg-white/80 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-950">Published graph</h2>
            <p className="mt-0.5 text-sm text-stone-600">
              {active
                ? `Version ${active.version} · ${active.spec.concepts.length} concepts · published ${formatDate(active.createdAt)}`
                : `${className} has no concept graph yet, so students don’t see the Tutor or a mastery map.`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {active && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void createDraft({ from: 'active' })}
                  className="rounded-xl bg-slate-950 px-3.5 py-2 text-sm font-semibold text-white disabled:opacity-40"
                >
                  Edit as new draft
                </button>
                <button
                  type="button"
                  onClick={() => downloadJson(`${active.spec.course || 'concept-graph'}-v${active.version}.json`, active.spec)}
                  className="rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-sm text-slate-900"
                >
                  Export JSON
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void createDraft({ from: 'empty', course: active?.spec.course ?? className })}
              className="rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:opacity-40"
            >
              Start from scratch
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
              className="rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:opacity-40"
            >
              Import JSON…
            </button>
            <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={(event) => void importFile(event)} />
          </div>
        </div>
        {active && (
          <div className="mt-4">
            <ConceptDagView
              spec={active.spec}
              ariaLabel="Published concept graph"
              appearance={(id) => ({
                fill: '#f8fafc',
                stroke: '#94a3b8',
                title: active.spec.concepts.find((c) => c.id === id)?.name ?? id,
              })}
            />
          </div>
        )}
      </section>

      <section className="rounded-[24px] border border-stone-200 bg-white/80 p-5">
        <h2 className="text-base font-semibold text-slate-950">Drafts</h2>
        {drafts.length === 0 ? (
          <p className="mt-1 text-sm text-stone-600">No open drafts. Edits happen in a draft and reach students only when you publish.</p>
        ) : (
          <ul className="mt-3 divide-y divide-stone-200">
            {drafts.map((draft) => (
              <li key={draft.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900">
                    {SOURCE_LABEL[draft.source]} · {draft.conceptCount} concepts
                    {draft.status === 'generating' && <span className="ml-2 text-xs text-sky-700">Generating…</span>}
                    {draft.status === 'failed' && <span className="ml-2 text-xs text-rose-700">Failed</span>}
                  </p>
                  <p className="text-xs text-stone-500">
                    Edited {formatDate(draft.updatedAt)}
                    {draft.errorMessage ? ` · ${draft.errorMessage}` : ''}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy || draft.status !== 'ready'}
                    onClick={() => void openExisting(draft.id)}
                    className="rounded-lg bg-slate-950 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => removeDraft(draft.id)}
                    className="rounded-lg px-3 py-1.5 text-sm text-stone-600 hover:bg-stone-100 hover:text-rose-700 disabled:opacity-40"
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {versions.length > 0 && (
        <section className="rounded-[24px] border border-stone-200 bg-white/80 p-5">
          <h2 className="text-base font-semibold text-slate-950">Version history</h2>
          <ul className="mt-3 divide-y divide-stone-200">
            {versions.map((version) => (
              <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <span className="text-slate-900">
                  Version {version.version}
                  {version.isActive && <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-800 ring-1 ring-emerald-200">Active</span>}
                  <span className="ml-2 text-xs text-stone-500">
                    {version.conceptCount} concepts · {formatDate(version.createdAt)}
                  </span>
                </span>
                {!version.isActive && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void createDraft({ from: 'version', graphId: version.id })}
                    className="text-sm text-sky-700 hover:underline disabled:opacity-40"
                  >
                    Restore as draft
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
