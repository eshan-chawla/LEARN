'use client';

import { useState } from 'react';
import {
  addEdge,
  addMisconception,
  allowedPrerequisites,
  dependentsOf,
  parseKeywords,
  prerequisitesOf,
  removeConcept,
  removeEdge,
  removeMisconception,
  renameConceptId,
  updateConcept,
  updateMisconception,
} from '@/lib/graph-authoring/edit';
import { LOW_CONFIDENCE, type EdgeProvenance } from '@/lib/graph-authoring/provenance';
import type { GraphIssue } from '@/lib/tutor/graph-validate';
import type { BktParams, ConceptGraphSpec } from '@/lib/tutor/types';

interface ConceptFormProps {
  spec: ConceptGraphSpec;
  conceptId: string;
  /** True when the id exists in the published graph: renaming would drop learners' mastery. */
  idLocked: boolean;
  errors: GraphIssue[];
  warnings: GraphIssue[];
  onChange: (spec: ConceptGraphSpec, selectId?: string | null) => void;
  onSelect: (conceptId: string) => void;
  /** AI drafts: where the concept came from, and the suggestion behind each prerequisite edge. */
  aiSources?: string | null;
  aiIsNew?: boolean;
  edgeInfo?: (from: string, to: string) => EdgeProvenance | null;
}

const inputClass = 'w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm focus:border-sky-600 focus:outline-none';
const labelClass = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-stone-500';
const BKT_FIELDS: Array<{ key: keyof BktParams; label: string; help: string }> = [
  { key: 'pInit', label: 'Prior', help: 'Chance a student already knows it' },
  { key: 'pTransit', label: 'Learn rate', help: 'Chance of learning it per practice' },
  { key: 'pSlip', label: 'Slip', help: 'Chance a student who knows it still answers wrong' },
  { key: 'pGuess', label: 'Guess', help: 'Chance a student who does not know it answers right' },
];

/**
 * Edits one concept: name, id (until published), description, keywords, prerequisites,
 * misconceptions, and optional BKT overrides. Remount with `key={conceptId}` so local text
 * fields reset when the selection changes.
 */
export function ConceptForm({
  spec,
  conceptId,
  idLocked,
  errors,
  warnings,
  onChange,
  onSelect,
  aiSources,
  aiIsNew,
  edgeInfo,
}: ConceptFormProps) {
  const concept = spec.concepts.find((c) => c.id === conceptId);
  const [idText, setIdText] = useState(conceptId);
  const [idError, setIdError] = useState<string | null>(null);
  const [keywordText, setKeywordText] = useState((concept?.keywords ?? []).join(', '));

  if (!concept) return null;
  const names = new Map(spec.concepts.map((c) => [c.id, c.name || c.id]));
  const prerequisites = prerequisitesOf(spec, conceptId);
  const dependents = dependentsOf(spec, conceptId);
  const candidates = allowedPrerequisites(spec, conceptId);

  function commitId() {
    const next = idText.trim();
    if (next === conceptId) return setIdError(null);
    const renamed = renameConceptId(spec, conceptId, next);
    if (!renamed) {
      setIdError('Use lowercase letters, digits and underscores, starting with a letter, and not an id already in use.');
      return;
    }
    setIdError(null);
    onChange(renamed, next);
  }

  function commitKeywords() {
    const keywords = parseKeywords(keywordText);
    setKeywordText(keywords.join(', '));
    onChange(updateConcept(spec, conceptId, { keywords }));
  }

  function setBkt(key: keyof BktParams, raw: string) {
    const bkt = { ...(concept!.bkt ?? {}) };
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(value)) delete bkt[key];
    else bkt[key] = value;
    onChange(updateConcept(spec, conceptId, { bkt: Object.keys(bkt).length > 0 ? bkt : undefined }));
  }

  function deleteConcept() {
    const warning = idLocked
      ? `Delete "${concept!.name}"? It is in the published graph: once you publish this draft, every student's mastery for it is dropped.`
      : `Delete "${concept!.name}" and its prerequisite links?`;
    if (window.confirm(warning)) onChange(removeConcept(spec, conceptId), null);
  }

  return (
    <div className="space-y-5 rounded-2xl border border-stone-200 bg-white/80 p-4">
      {(aiSources || aiIsNew) && (
        <p className="rounded-xl bg-violet-50 px-3 py-2 text-xs text-violet-900 ring-1 ring-violet-200">
          {aiIsNew ? 'Suggested by AI' : 'Existing concept'}
          {aiSources ? ` · from ${aiSources}` : ''}
        </p>
      )}
      {errors.length + warnings.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-stone-50 p-3 text-xs">
          {errors.map((issue, index) => (
            <li key={`e${index}`} className="text-rose-700">{issue.message}</li>
          ))}
          {warnings.map((issue, index) => (
            <li key={`w${index}`} className="text-amber-700">{issue.message}</li>
          ))}
        </ul>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className={labelClass} htmlFor="concept-name">Name</label>
          <input
            id="concept-name"
            value={concept.name}
            onChange={(event) => onChange(updateConcept(spec, conceptId, { name: event.target.value }))}
            className={inputClass}
          />
        </div>
        <div>
          <label className={labelClass} htmlFor="concept-id">Id</label>
          <input
            id="concept-id"
            value={idText}
            disabled={idLocked}
            onChange={(event) => setIdText(event.target.value)}
            onBlur={commitId}
            onKeyDown={(event) => event.key === 'Enter' && commitId()}
            className={`${inputClass} font-mono disabled:bg-stone-100 disabled:text-stone-500`}
          />
          <p className="mt-1 text-xs text-stone-500">
            {idLocked ? 'Locked: this concept is published and students have mastery recorded under this id.' : 'Used internally; set from the name.'}
          </p>
          {idError && <p className="mt-1 text-xs text-rose-700">{idError}</p>}
        </div>
      </div>

      <div>
        <label className={labelClass} htmlFor="concept-description">Description</label>
        <textarea
          id="concept-description"
          rows={2}
          value={concept.description ?? ''}
          onChange={(event) => onChange(updateConcept(spec, conceptId, { description: event.target.value }))}
          placeholder="One or two sentences the tutor and the diagnoser use to recognise this concept."
          className={inputClass}
        />
      </div>

      <div>
        <label className={labelClass} htmlFor="concept-keywords">Keywords</label>
        <input
          id="concept-keywords"
          value={keywordText}
          onChange={(event) => setKeywordText(event.target.value)}
          onBlur={commitKeywords}
          placeholder="Terms from the lecture slides, comma separated"
          className={inputClass}
        />
        <p className="mt-1 text-xs text-stone-500">3–6 terms that appear on the slides. Retrieval and concept tagging match on these.</p>
      </div>

      <div>
        <span className={labelClass}>Prerequisites</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {prerequisites.map((id) => {
            const info = edgeInfo?.(id, conceptId) ?? null;
            const suggested = info?.isNew ?? false;
            const weak = suggested && info!.confidence < LOW_CONFIDENCE;
            return (
            <span
              key={id}
              title={suggested ? `AI suggestion, confidence ${info!.confidence.toFixed(2)}${info!.reason ? `: ${info!.reason}` : ''}` : undefined}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ${
                weak ? 'border border-dashed border-amber-400 bg-amber-50 text-amber-900' : 'bg-sky-50 text-sky-900 ring-1 ring-sky-200'
              }`}
            >
              <button type="button" onClick={() => onSelect(id)} className="hover:underline">{names.get(id)}</button>
              {suggested && <span className="text-[10px] opacity-70">AI {Math.round(info!.confidence * 100)}%</span>}
              <button
                type="button"
                aria-label={`Remove prerequisite ${names.get(id)}`}
                onClick={() => onChange(removeEdge(spec, id, conceptId))}
                className="text-sky-700 hover:text-rose-700"
              >
                ×
              </button>
            </span>
            );
          })}
          <select
            value=""
            aria-label="Add a prerequisite"
            onChange={(event) => {
              const next = event.target.value && addEdge(spec, event.target.value, conceptId);
              if (next) onChange(next);
            }}
            className="rounded-full border border-dashed border-stone-300 bg-white px-2.5 py-1 text-xs text-stone-600"
          >
            <option value="">+ Add prerequisite…</option>
            {candidates.map((id) => (
              <option key={id} value={id}>{names.get(id)}</option>
            ))}
          </select>
        </div>
        <p className="mt-1 text-xs text-stone-500">
          Concepts a student must understand first. Choices that would create a loop are hidden.
          {dependents.length > 0 && (
            <>
              {' '}Required by:{' '}
              {dependents.map((id, index) => (
                <span key={id}>
                  {index > 0 && ', '}
                  <button type="button" onClick={() => onSelect(id)} className="text-sky-700 hover:underline">{names.get(id)}</button>
                </span>
              ))}
              .
            </>
          )}
        </p>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className={labelClass}>Misconceptions</span>
          <button
            type="button"
            onClick={() => onChange(addMisconception(spec, conceptId).spec)}
            className="text-xs font-semibold text-sky-700 hover:underline"
          >
            + Add misconception
          </button>
        </div>
        {(concept.misconceptions ?? []).length === 0 && (
          <p className="text-xs text-stone-500">Common wrong beliefs about this concept. The tutor refutes them and asks the probe to confirm.</p>
        )}
        <div className="space-y-3">
          {(concept.misconceptions ?? []).map((misconception) => (
            <div key={misconception.id} className="rounded-xl border border-stone-200 p-3">
              <div className="mb-2 flex items-center justify-between">
                <code className="text-xs text-stone-500">{misconception.id}</code>
                <button
                  type="button"
                  onClick={() => onChange(removeMisconception(spec, conceptId, misconception.id))}
                  className="text-xs text-stone-500 hover:text-rose-700"
                >
                  Remove
                </button>
              </div>
              <textarea
                rows={2}
                value={misconception.description}
                aria-label={`${misconception.id} description`}
                onChange={(event) => onChange(updateMisconception(spec, conceptId, misconception.id, { description: event.target.value }))}
                placeholder="The wrong belief, e.g. “gradients flow forward from the input to the loss”"
                className={`${inputClass} mb-2`}
              />
              <input
                value={misconception.probe}
                aria-label={`${misconception.id} probe question`}
                onChange={(event) => onChange(updateMisconception(spec, conceptId, misconception.id, { probe: event.target.value }))}
                placeholder="Probe: a question someone holding this belief answers wrongly"
                className={inputClass}
              />
            </div>
          ))}
        </div>
      </div>

      <details className="rounded-xl border border-stone-200 p-3">
        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-stone-500">Advanced: learning-model parameters</summary>
        <p className="mt-2 text-xs text-stone-500">Leave blank to use the graph defaults ({BKT_FIELDS.map((f) => `${f.label.toLowerCase()} ${spec.defaults?.bkt?.[f.key] ?? '–'}`).join(', ')}).</p>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {BKT_FIELDS.map((field) => (
            <label key={field.key} className="text-xs text-stone-600" title={field.help}>
              {field.label}
              <input
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={concept.bkt?.[field.key] ?? ''}
                onChange={(event) => setBkt(field.key, event.target.value)}
                className={`${inputClass} mt-1`}
              />
            </label>
          ))}
        </div>
      </details>

      <div className="flex justify-end border-t border-stone-200 pt-3">
        <button type="button" onClick={deleteConcept} className="text-sm text-rose-700 hover:underline">Delete concept</button>
      </div>
    </div>
  );
}
