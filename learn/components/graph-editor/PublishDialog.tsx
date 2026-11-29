'use client';

import { useEffect, useRef } from 'react';
import type { GraphDiff } from '@/lib/tutor/graph-diff';

interface PublishDialogProps {
  diff: GraphDiff;
  names: Map<string, string>;
  hasPublishedGraph: boolean;
  publishing: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Confirms a publish: what changes for students, and what learner data is dropped. */
export function PublishDialog({ diff, names, hasPublishedGraph, publishing, error, onConfirm, onCancel }: PublishDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const name = (id: string) => names.get(id) ?? id;
  const edge = (e: { from: string; to: string }) => `${name(e.from)} → ${name(e.to)}`;

  return (
    <dialog
      ref={dialogRef}
      onCancel={(event) => {
        event.preventDefault();
        if (!publishing) onCancel();
      }}
      className="w-[min(36rem,calc(100vw-2rem))] rounded-2xl border border-stone-200 p-0 shadow-xl backdrop:bg-slate-950/40"
    >
      <div className="p-5">
        <h2 className="text-lg font-semibold text-slate-950">Publish this graph?</h2>
        <p className="mt-1 text-sm text-stone-600">
          {hasPublishedGraph
            ? 'Students will see the new graph on their next visit to the Tutor. The current version is kept in the history.'
            : 'This becomes the class’s first concept graph. Students will see the Tutor and mastery map.'}
        </p>

        {diff.empty ? (
          <p className="mt-4 rounded-xl bg-stone-50 p-3 text-sm text-stone-600">No changes compared with the published graph.</p>
        ) : (
          <dl className="mt-4 max-h-72 space-y-3 overflow-y-auto text-sm">
            {diff.addedConcepts.length > 0 && <Section title={`Added concepts (${diff.addedConcepts.length})`} items={diff.addedConcepts.map(name)} />}
            {diff.changedConcepts.length > 0 && (
              <Section
                title={`Edited concepts (${diff.changedConcepts.length})`}
                items={diff.changedConcepts.map((c) => `${name(c.conceptId)}: ${c.fields.join(', ')}`)}
              />
            )}
            {diff.addedEdges.length > 0 && <Section title={`New prerequisites (${diff.addedEdges.length})`} items={diff.addedEdges.map(edge)} />}
            {diff.removedEdges.length > 0 && <Section title={`Removed prerequisites (${diff.removedEdges.length})`} items={diff.removedEdges.map(edge)} />}
            {diff.removedConcepts.length > 0 && (
              <div className="rounded-xl bg-rose-50 p-3 ring-1 ring-rose-200">
                <dt className="font-semibold text-rose-800">Removed concepts ({diff.removedConcepts.length})</dt>
                <dd className="mt-1 text-rose-800">{diff.removedConcepts.map(name).join(', ')}</dd>
                <dd className="mt-1 text-xs text-rose-700">Every student’s mastery for these concepts is dropped when you publish.</dd>
              </div>
            )}
            {(diff.courseChanged || diff.defaultsChanged) && (
              <Section
                title="Graph settings"
                items={[diff.courseChanged ? 'Course name changed' : '', diff.defaultsChanged ? 'Default learning-model parameters changed' : ''].filter(Boolean)}
              />
            )}
          </dl>
        )}

        {error && <p className="mt-3 text-sm text-rose-700">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={publishing} className="rounded-xl px-4 py-2 text-sm text-stone-700 hover:bg-stone-100 disabled:opacity-40">
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={publishing}
            className="rounded-xl bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-40"
          >
            {publishing ? 'Publishing…' : 'Publish'}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function Section({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <dt className="font-semibold text-slate-900">{title}</dt>
      <dd className="mt-0.5 text-stone-700">{items.join(', ')}</dd>
    </div>
  );
}
