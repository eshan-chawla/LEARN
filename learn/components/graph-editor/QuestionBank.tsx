'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { needsOptionFeedback } from '@/lib/quiz-bank/option-feedback';
import type { QuizGenerationJob, QuizItemRow, QuizItemStatus, QuizOption } from '@/lib/quiz-bank/types';
import type { QuizSource } from '@/lib/quiz/grade';
import type { ConceptGraphSpec } from '@/lib/tutor/types';

interface QuestionBankProps {
  classId: string;
  spec: ConceptGraphSpec;
  getAccessToken: () => Promise<string | null>;
}

/** Concepts with fewer approved questions than this are offered for generation. */
const TARGET_APPROVED = 3;
const MAX_CONCEPTS_PER_RUN = 40;
const POLL_MS = 5000;
/** Matches STALLED_JOB_MS in lib/quiz-bank/service.ts: a run silent this long was probably killed. */
const STALLED_MS = 20 * 60 * 1000;
const isStalled = (job: QuizGenerationJob) => Date.now() - Date.parse(job.updatedAt) > STALLED_MS;
const STATUS_FILTERS: Array<QuizItemStatus | 'all'> = ['pending', 'approved', 'rejected', 'all'];
const STATUS_STYLE: Record<QuizItemStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 ring-amber-200',
  approved: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  rejected: 'bg-stone-100 text-stone-600 ring-stone-200',
};

class BankApiError extends Error {
  constructor(
    message: string,
    readonly issues: string[] = []
  ) {
    super(message);
  }
}

function sourceLabel(source: QuizSource) {
  const name = source.title || source.file_name || 'Lecture';
  return source.page ? `${name}, p. ${source.page}` : name;
}

/**
 * Instructor question bank for the published graph: AI generation runs, review (approve / reject /
 * edit), and hand-written questions. Students only ever see approved questions.
 */
export function QuestionBank({ classId, spec, getAccessToken }: QuestionBankProps) {
  const [items, setItems] = useState<QuizItemRow[]>([]);
  const [jobs, setJobs] = useState<QuizGenerationJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conceptFilter, setConceptFilter] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<QuizItemStatus | 'all'>('pending');
  const [editing, setEditing] = useState<QuizItemRow | 'new' | null>(null);
  const [explaining, setExplaining] = useState<{ done: number; total: number } | null>(null);
  const stopExplaining = useRef(false);

  const api = useCallback(
    async <T,>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path = '', body?: unknown): Promise<T> => {
      const token = await getAccessToken();
      if (!token) throw new BankApiError('Your session expired. Please sign in again.');
      const response = await fetch(`/api/classes/${classId}/quiz-items${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new BankApiError(payload.error ?? `Request failed (${response.status})`, payload.issues ?? []);
      return payload as T;
    },
    [classId, getAccessToken]
  );

  const refresh = useCallback(async () => {
    try {
      const payload = await api<{ items: QuizItemRow[]; jobs: QuizGenerationJob[] }>('GET');
      setItems(payload.items);
      setJobs(payload.jobs);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const latestJob = jobs[0] ?? null;
  const jobActive = (latestJob?.status === 'queued' || latestJob?.status === 'running') && !isStalled(latestJob);
  useEffect(() => {
    if (!jobActive) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [jobActive, refresh]);

  const names = useMemo(() => new Map(spec.concepts.map((c) => [c.id, c.name || c.id])), [spec]);
  const counts = useMemo(() => {
    const map = new Map<string, Record<QuizItemStatus, number>>();
    for (const item of items) {
      const entry = map.get(item.conceptId) ?? { pending: 0, approved: 0, rejected: 0 };
      entry[item.status] += 1;
      map.set(item.conceptId, entry);
    }
    return map;
  }, [items]);
  const underTarget = spec.concepts.filter((c) => (counts.get(c.id)?.approved ?? 0) < TARGET_APPROVED).map((c) => c.id);
  const orphaned = items.filter((item) => !names.has(item.conceptId));
  const visible = items.filter(
    (item) =>
      (conceptFilter === null ? true : item.conceptId === conceptFilter) && (statusFilter === 'all' || item.status === statusFilter)
  );
  const visiblePending = visible.filter((item) => item.status === 'pending');
  /** Questions students can (or soon will) see whose wrong options lack an explanation. */
  const missingFeedback = items.filter((item) => item.status !== 'rejected' && needsOptionFeedback(item));

  const replaceItem = (updated: QuizItemRow) => setItems((current) => current.map((i) => (i.id === updated.id ? updated : i)));

  /** One AI call per question, in sequence, so each finishes well inside the route's time limit. */
  async function explain(targets: QuizItemRow[]) {
    if (targets.length === 0 || explaining) return;
    stopExplaining.current = false;
    setError(null);
    setNotice(null);
    setExplaining({ done: 0, total: targets.length });
    const failures: string[] = [];
    let done = 0;
    for (const target of targets) {
      if (stopExplaining.current) break;
      try {
        const { item } = await api<{ item: QuizItemRow }>('POST', `/${target.id}/explain`);
        replaceItem(item);
      } catch (err) {
        failures.push(err instanceof Error ? err.message : String(err));
      }
      done += 1;
      setExplaining({ done, total: targets.length });
    }
    setExplaining(null);
    const written = done - failures.length;
    if (failures.length > 0) {
      setError(`Explanations failed for ${failures.length} question${failures.length === 1 ? '' : 's'}: ${failures[0]}`);
    }
    if (written > 0) {
      setNotice(`Added explanations to ${written} question${written === 1 ? '' : 's'}. Review them on each card, and edit any you want to change.`);
    }
  }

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

  const generate = (conceptIds: string[]) =>
    run(async () => {
      const ids = conceptIds.slice(0, MAX_CONCEPTS_PER_RUN);
      await api('POST', '/generate', { conceptIds: ids });
      setNotice(
        `Generating questions for ${ids.length} concept${ids.length === 1 ? '' : 's'}. They arrive as pending for your review.${
          conceptIds.length > ids.length ? ` (${conceptIds.length - ids.length} more concepts left for the next run.)` : ''
        }`
      );
      await refresh();
    });

  const setStatus = (ids: string[], status: QuizItemStatus) =>
    run(async () => {
      if (ids.length === 1) await api('PATCH', `/${ids[0]}`, { status });
      else await api('POST', '/bulk', { ids, status });
      await refresh();
    });

  const remove = (id: string) => {
    if (!window.confirm('Delete this question? Students’ past answers to it are deleted too.')) return;
    void run(async () => {
      await api('DELETE', `/${id}`);
      await refresh();
    });
  };

  if (loading) return <p className="text-sm text-stone-600">Loading questions…</p>;

  return (
    <div className="space-y-4">
      {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">{error}</p>}
      {notice && <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-200">{notice}</p>}
      {latestJob && <JobBanner job={latestJob} names={names} />}

      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <nav className="rounded-2xl border border-stone-200 bg-white/80 p-2 lg:max-h-[40rem] lg:overflow-y-auto" aria-label="Concepts">
          <button
            type="button"
            onClick={() => setConceptFilter(null)}
            className={`w-full rounded-lg px-2.5 py-1.5 text-left text-sm ${conceptFilter === null ? 'bg-sky-50 font-semibold text-sky-900' : 'text-slate-800 hover:bg-stone-50'}`}
          >
            All concepts <span className="text-xs text-stone-500">({items.length})</span>
          </button>
          {spec.concepts.map((concept) => {
            const c = counts.get(concept.id);
            return (
              <button
                key={concept.id}
                type="button"
                onClick={() => setConceptFilter(concept.id)}
                className={`mt-0.5 w-full rounded-lg px-2.5 py-1.5 text-left text-sm ${conceptFilter === concept.id ? 'bg-sky-50 font-semibold text-sky-900' : 'text-slate-800 hover:bg-stone-50'}`}
              >
                <span className="block truncate">{concept.name || concept.id}</span>
                <span className={`text-xs ${(c?.approved ?? 0) < TARGET_APPROVED ? 'text-amber-700' : 'text-stone-500'}`}>
                  {c?.approved ?? 0} approved{c?.pending ? ` · ${c.pending} pending` : ''}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-stone-200 bg-white/80 p-3">
            {conceptFilter ? (
              <button
                type="button"
                disabled={busy || jobActive}
                onClick={() => void generate([conceptFilter])}
                className="rounded-lg bg-violet-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
              >
                Generate for {names.get(conceptFilter)}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || jobActive || underTarget.length === 0}
                onClick={() => void generate(underTarget)}
                title={underTarget.length === 0 ? `Every concept has ${TARGET_APPROVED}+ approved questions` : undefined}
                className="rounded-lg bg-violet-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
              >
                Generate for {underTarget.length} concept{underTarget.length === 1 ? '' : 's'} with &lt; {TARGET_APPROVED} approved
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => setEditing('new')}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm text-slate-900 disabled:opacity-40"
            >
              Write a question
            </button>
            {explaining ? (
              <button
                type="button"
                onClick={() => (stopExplaining.current = true)}
                className="rounded-lg border border-violet-300 bg-violet-50 px-3 py-1.5 text-sm text-violet-900"
                aria-live="polite"
              >
                Writing explanations {explaining.done}/{explaining.total}… Stop
              </button>
            ) : (
              missingFeedback.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void explain(missingFeedback)}
                  title="Writes, for each wrong option, why a student might pick it and why it is wrong"
                  className="rounded-lg border border-violet-300 bg-white px-3 py-1.5 text-sm text-violet-900 disabled:opacity-40"
                >
                  Add wrong-answer explanations ({missingFeedback.length})
                </button>
              )
            )}
            <div className="ml-auto flex items-center gap-1" role="group" aria-label="Filter by status">
              {STATUS_FILTERS.map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`rounded-lg px-2.5 py-1 text-xs capitalize ${statusFilter === status ? 'bg-slate-900 text-white' : 'text-stone-600 hover:bg-stone-100'}`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          {visiblePending.length > 1 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void setStatus(visiblePending.map((i) => i.id), 'approved')}
              className="text-sm text-emerald-700 hover:underline disabled:opacity-40"
            >
              Approve all {visiblePending.length} pending shown
            </button>
          )}

          {editing && (
            <QuizItemForm
              spec={spec}
              initial={editing === 'new' ? null : editing}
              defaultConceptId={conceptFilter ?? spec.concepts[0]?.id ?? ''}
              onCancel={() => setEditing(null)}
              onSave={async (body) => {
                if (editing === 'new') await api('POST', '', body);
                else await api('PATCH', `/${editing.id}`, body);
                setEditing(null);
                await refresh();
              }}
            />
          )}

          {visible.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-stone-300 bg-white p-6 text-center text-sm text-stone-500">
              {items.length === 0
                ? 'No questions yet. Generate some from the lecture slides, or write your own.'
                : `No ${statusFilter === 'all' ? '' : `${statusFilter} `}questions here.`}
            </p>
          ) : (
            <ul className="space-y-3">
              {visible.map((item) => (
                <li key={item.id}>
                  <QuizItemCard
                    item={item}
                    conceptName={names.get(item.conceptId) ?? `${item.conceptId} (not in the published graph)`}
                    misconceptions={new Map(spec.concepts.flatMap((c) => (c.misconceptions ?? []).map((m) => [m.id, m.description] as const)))}
                    busy={busy || Boolean(explaining)}
                    onExplain={needsOptionFeedback(item) ? () => void explain([item]) : undefined}
                    onStatus={(status) => void setStatus([item.id], status)}
                    onEdit={() => setEditing(item)}
                    onDelete={() => remove(item.id)}
                  />
                </li>
              ))}
            </ul>
          )}
          {orphaned.length > 0 && (
            <p className="text-xs text-stone-500">
              {orphaned.length} question{orphaned.length === 1 ? '' : 's'} belong to concepts no longer in the published graph; students don’t see them.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function JobBanner({ job, names }: { job: QuizGenerationJob; names: Map<string, string> }) {
  const label = job.conceptIds.length === 1 ? names.get(job.conceptIds[0]) ?? job.conceptIds[0] : `${job.conceptIds.length} concepts`;
  if ((job.status === 'queued' || job.status === 'running') && isStalled(job)) {
    return (
      <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
        Question generation for {label} stopped responding. Any questions it finished are listed below; you can start a new run.
      </p>
    );
  }
  if (job.status === 'queued' || job.status === 'running') {
    return (
      <p className="rounded-xl bg-violet-50 px-3 py-2 text-sm text-violet-900 ring-1 ring-violet-200" aria-live="polite">
        Generating questions for {label}… this usually takes a minute or two.
      </p>
    );
  }
  if (job.status === 'failed') {
    return (
      <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">
        Question generation for {label} failed{job.errorMessage ? `: ${job.errorMessage}` : '.'}
      </p>
    );
  }
  const failures = Object.entries(job.result.concepts ?? {}).filter(([, r]) => r.error);
  return (
    <p className="rounded-xl bg-stone-50 px-3 py-2 text-sm text-stone-700 ring-1 ring-stone-200">
      Last run added {job.insertedCount} question{job.insertedCount === 1 ? '' : 's'} for {label}, waiting for review under “pending”.
      {failures.length > 0 && ` ${failures.length} concept${failures.length === 1 ? '' : 's'} failed: ${failures.map(([id]) => names.get(id) ?? id).join(', ')}.`}
    </p>
  );
}

interface QuizItemCardProps {
  item: QuizItemRow;
  conceptName: string;
  misconceptions: Map<string, string>;
  busy: boolean;
  /** Present when some wrong option has no explanation yet. */
  onExplain?: () => void;
  onStatus: (status: QuizItemStatus) => void;
  onEdit: () => void;
  onDelete: () => void;
}

function QuizItemCard({ item, conceptName, misconceptions, busy, onExplain, onStatus, onEdit, onDelete }: QuizItemCardProps) {
  return (
    <article className="rounded-2xl border border-stone-200 bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={`rounded-full px-2 py-0.5 capitalize ring-1 ${STATUS_STYLE[item.status]}`}>{item.status}</span>
        <span className="text-stone-500">{conceptName}</span>
        <span className="text-stone-400">· {item.generatedBy === 'ai' ? 'AI-generated' : 'Written by an instructor'}</span>
      </div>
      <p className="mt-2 font-medium text-slate-950">{item.stem}</p>
      <ol className="mt-2 space-y-1">
        {item.options.map((option, index) => (
          <li
            key={index}
            className={`flex flex-wrap items-baseline gap-2 rounded-lg px-2.5 py-1.5 ${index === item.correctIndex ? 'bg-emerald-50 text-emerald-950' : 'bg-stone-50 text-slate-800'}`}
          >
            <span className="font-mono text-xs text-stone-500">{String.fromCharCode(65 + index)}</span>
            <span className="min-w-0 flex-1">{option.text}</span>
            {index === item.correctIndex && <span className="text-xs font-semibold text-emerald-700">Correct</span>}
            {option.misconceptionId && (
              <span className="text-xs text-rose-700" title={misconceptions.get(option.misconceptionId) ?? undefined}>
                Misconception {option.misconceptionId}
              </span>
            )}
            {option.feedback ? (
              <span className="basis-full pl-5 text-xs text-stone-600">{option.feedback}</span>
            ) : (
              index !== item.correctIndex && <span className="basis-full pl-5 text-xs italic text-amber-700">No explanation for this answer yet</span>
            )}
          </li>
        ))}
      </ol>
      {item.explanation && <p className="mt-2 text-xs text-stone-600">{item.explanation}</p>}
      {item.sources.length > 0 && <p className="mt-1 text-xs text-stone-500">From: {item.sources.map(sourceLabel).join(' · ')}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {item.status !== 'approved' && (
          <button type="button" disabled={busy} onClick={() => onStatus('approved')} className="rounded-lg bg-emerald-700 px-3 py-1 text-xs font-semibold text-white disabled:opacity-40">
            Approve
          </button>
        )}
        {item.status !== 'rejected' && (
          <button type="button" disabled={busy} onClick={() => onStatus('rejected')} className="rounded-lg border border-stone-300 px-3 py-1 text-xs text-slate-800 disabled:opacity-40">
            Reject
          </button>
        )}
        {onExplain && (
          <button type="button" disabled={busy} onClick={onExplain} className="rounded-lg px-3 py-1 text-xs text-violet-800 hover:bg-violet-50 disabled:opacity-40">
            Write explanations with AI
          </button>
        )}
        <button type="button" disabled={busy} onClick={onEdit} className="rounded-lg px-3 py-1 text-xs text-sky-700 hover:bg-sky-50 disabled:opacity-40">
          Edit
        </button>
        <button type="button" disabled={busy} onClick={onDelete} className="rounded-lg px-3 py-1 text-xs text-stone-600 hover:bg-stone-100 hover:text-rose-700 disabled:opacity-40">
          Delete
        </button>
      </div>
    </article>
  );
}

interface QuizItemFormProps {
  spec: ConceptGraphSpec;
  initial: QuizItemRow | null;
  defaultConceptId: string;
  onSave: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}

const blankOption = (): QuizOption => ({ text: '', misconceptionId: null, feedback: null });
const blankOptions = (): QuizOption[] => Array.from({ length: 4 }, blankOption);

function QuizItemForm({ spec, initial, defaultConceptId, onSave, onCancel }: QuizItemFormProps) {
  const [conceptId, setConceptId] = useState(initial?.conceptId ?? defaultConceptId);
  const [stem, setStem] = useState(initial?.stem ?? '');
  const [options, setOptions] = useState<QuizOption[]>(initial?.options ?? blankOptions());
  const [correctIndex, setCorrectIndex] = useState(initial?.correctIndex ?? 0);
  const [explanation, setExplanation] = useState(initial?.explanation ?? '');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const misconceptions = spec.concepts.find((c) => c.id === conceptId)?.misconceptions ?? [];
  const inputClass = 'w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm focus:border-sky-600 focus:outline-none';

  const updateOption = (index: number, patch: Partial<QuizOption>) =>
    setOptions((current) => current.map((option, i) => (i === index ? { ...option, ...patch } : option)));

  async function save() {
    setSaving(true);
    setErrors([]);
    try {
      await onSave({ conceptId, stem, options, correctIndex, explanation });
    } catch (err) {
      setErrors(err instanceof BankApiError && err.issues.length > 0 ? err.issues : [err instanceof Error ? err.message : String(err)]);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-sky-200 bg-sky-50/40 p-4 text-sm">
      <h3 className="font-semibold text-slate-950">{initial ? 'Edit question' : 'New question'}</h3>
      {errors.length > 0 && (
        <ul className="space-y-0.5 rounded-xl bg-rose-50 p-3 text-xs text-rose-800 ring-1 ring-rose-200">
          {errors.map((message, i) => (
            <li key={i}>{message}</li>
          ))}
        </ul>
      )}
      <label className="block">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-stone-500">Concept</span>
        <select
          value={conceptId}
          onChange={(event) => {
            setConceptId(event.target.value);
            setOptions((current) => current.map((o) => ({ ...o, misconceptionId: null })));
          }}
          className={inputClass}
        >
          {spec.concepts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name || c.id}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-stone-500">Question</span>
        <textarea value={stem} onChange={(event) => setStem(event.target.value)} rows={2} maxLength={1000} className={inputClass} />
      </label>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-stone-500">Options (select the correct one)</legend>
        {options.map((option, index) => (
          <div key={index} className="flex flex-wrap items-center gap-2">
            <input
              type="radio"
              name="correct-option"
              checked={correctIndex === index}
              onChange={() => {
                setCorrectIndex(index);
                updateOption(index, { misconceptionId: null });
              }}
              aria-label={`Option ${index + 1} is correct`}
            />
            <input
              value={option.text}
              onChange={(event) => updateOption(index, { text: event.target.value })}
              maxLength={400}
              placeholder={`Option ${String.fromCharCode(65 + index)}`}
              className={`${inputClass} min-w-0 flex-1`}
            />
            {misconceptions.length > 0 && (
              <select
                value={option.misconceptionId ?? ''}
                disabled={correctIndex === index}
                onChange={(event) => updateOption(index, { misconceptionId: event.target.value || null })}
                aria-label={`Misconception for option ${index + 1}`}
                className="rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs disabled:opacity-40"
              >
                <option value="">No misconception</option>
                {misconceptions.map((m) => (
                  <option key={m.id} value={m.id} title={m.description}>
                    {m.id}
                  </option>
                ))}
              </select>
            )}
            {options.length > 2 && (
              <button
                type="button"
                aria-label={`Remove option ${index + 1}`}
                onClick={() => {
                  setOptions((current) => current.filter((_, i) => i !== index));
                  setCorrectIndex((current) => (current === index ? 0 : current > index ? current - 1 : current));
                }}
                className="text-stone-400 hover:text-rose-700"
              >
                ×
              </button>
            )}
            <textarea
              value={option.feedback ?? ''}
              onChange={(event) => updateOption(index, { feedback: event.target.value || null })}
              rows={1}
              maxLength={600}
              aria-label={`Explanation for option ${index + 1}`}
              placeholder={
                correctIndex === index
                  ? 'Why this answer is right (optional)'
                  : 'Shown to students who pick this: why it is tempting, and why it is wrong'
              }
              className={`${inputClass} basis-full pl-2.5 text-xs`}
            />
          </div>
        ))}
        {options.length < 6 && (
          <button type="button" onClick={() => setOptions((current) => [...current, blankOption()])} className="text-xs text-sky-700 hover:underline">
            + Add option
          </button>
        )}
        {misconceptions.length > 0 && (
          <p className="text-xs text-stone-500">Tag a wrong option with the misconception it reflects; picking it counts as evidence for that misconception.</p>
        )}
      </fieldset>
      <label className="block">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-stone-500">Explanation of the answer (shown after answering)</span>
        <textarea value={explanation} onChange={(event) => setExplanation(event.target.value)} rows={2} maxLength={2000} className={inputClass} />
      </label>
      <div className="flex gap-2">
        <button type="button" disabled={saving} onClick={() => void save()} className="rounded-lg bg-slate-950 px-3.5 py-1.5 text-sm font-semibold text-white disabled:opacity-40">
          {saving ? 'Saving…' : initial ? 'Save changes' : 'Add question'}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3.5 py-1.5 text-sm text-stone-600 hover:bg-stone-100">
          Cancel
        </button>
      </div>
      {!initial && <p className="text-xs text-stone-500">Questions you write are approved right away.</p>}
    </section>
  );
}
