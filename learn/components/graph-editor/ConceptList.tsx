'use client';

import { useMemo, useState, type FormEvent } from 'react';
import type { ConceptGraphSpec } from '@/lib/tutor/types';

interface ConceptListProps {
  spec: ConceptGraphSpec;
  selectedId: string | null;
  onSelect: (conceptId: string) => void;
  onAdd: (name: string) => void;
  /** Concept ids with blocking errors / with warnings, for the status dots. */
  errorIds: Set<string>;
  warningIds: Set<string>;
}

/** Searchable list of the draft's concepts with an "add concept" field. */
export function ConceptList({ spec, selectedId, onSelect, onAdd, errorIds, warningIds }: ConceptListProps) {
  const [query, setQuery] = useState('');
  const [newName, setNewName] = useState('');

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? spec.concepts.filter((c) => `${c.name} ${c.id}`.toLowerCase().includes(q)) : spec.concepts;
  }, [query, spec.concepts]);

  function add(event: FormEvent) {
    event.preventDefault();
    if (!newName.trim()) return;
    onAdd(newName.trim());
    setNewName('');
  }

  return (
    <div className="flex h-full flex-col rounded-2xl border border-stone-200 bg-white/80 p-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-900">Concepts</h3>
        <span className="text-xs text-stone-500">{spec.concepts.length}</span>
      </div>
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search…"
        aria-label="Search concepts"
        className="mb-2 rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm focus:border-sky-600 focus:outline-none"
      />
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
        {visible.map((concept, index) => (
          <li key={`${concept.id}-${index}`}>
            <button
              type="button"
              onClick={() => onSelect(concept.id)}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition ${
                concept.id === selectedId ? 'bg-slate-900 text-white' : 'text-slate-800 hover:bg-stone-100'
              }`}
            >
              <span className="truncate">{concept.name || <em className="text-stone-400">Unnamed</em>}</span>
              {errorIds.has(concept.id) ? (
                <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500" title="Has errors" />
              ) : warningIds.has(concept.id) ? (
                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" title="Has warnings" />
              ) : null}
            </button>
          </li>
        ))}
        {visible.length === 0 && <li className="px-2.5 py-2 text-xs text-stone-500">No matching concepts.</li>}
      </ul>
      <form onSubmit={add} className="mt-2 flex gap-1.5 border-t border-stone-200 pt-2">
        <input
          value={newName}
          onChange={(event) => setNewName(event.target.value)}
          placeholder="New concept name"
          aria-label="New concept name"
          className="min-w-0 flex-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm focus:border-sky-600 focus:outline-none"
        />
        <button type="submit" disabled={!newName.trim()} className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40">
          Add
        </button>
      </form>
    </div>
  );
}
