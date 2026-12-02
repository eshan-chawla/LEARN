'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildAnswerFeedback } from '@/lib/quiz/feedback';
import type { QuizSource } from '@/lib/quiz/grade';
import type { QuizItemPublic } from '@/lib/quiz/select';
import type { MasteryView } from '@/lib/tutor/api';
import { quizDiscussionPrompt } from '@/lib/tutor/discuss';
import type { ConceptGraphSpec } from '@/lib/tutor/types';

export interface QuizAnswerPayload {
  conceptId: string;
  correct: boolean;
  chosenIndex: number;
  correctIndex: number;
  explanation: string;
  /** Per-option feedback aligned with the options ([] for questions without it, or before migration 10). */
  optionFeedback?: Array<string | null>;
  chosenMisconceptionId?: string | null;
  sources: QuizSource[];
  masteryBefore: number;
  masteryAfter: number;
  mastery: MasteryView;
  newlyMastered: string[];
  newlyReady: string[];
}

interface QuizPanelProps {
  classId: string;
  spec: ConceptGraphSpec;
  getAccessToken: () => Promise<string | null>;
  /** Focused quiz on one concept; null = adaptive quiz over the whole graph. */
  focusConceptId: string | null;
  length: number;
  /** Called after every graded answer so the map can update live. */
  onAnswered: (payload: QuizAnswerPayload) => void;
  /** Ends the quiz; askAbout pre-fills a tutor question about that concept. */
  onClose: (askAbout?: string) => void;
  /** Opens the tutor chat with this message drafted; the quiz stays where it is. */
  onDiscuss: (prompt: string) => void;
}

type Phase = 'loading' | 'question' | 'feedback' | 'summary' | 'empty';

function newSessionId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function sourceLabel(source: QuizSource) {
  const name = source.title || source.file_name || 'Lecture';
  return source.page ? `${name}, p. ${source.page}` : name;
}

/** A multiple-choice quiz session: question → feedback with explanation and slides → summary. */
export function QuizPanel({ classId, spec, getAccessToken, focusConceptId, length, onAnswered, onClose, onDiscuss }: QuizPanelProps) {
  const sessionId = useMemo(newSessionId, []);
  const names = useMemo(() => new Map(spec.concepts.map((c) => [c.id, c.name])), [spec]);
  const name = useCallback((id: string) => names.get(id) ?? id, [names]);
  const misconceptions = useMemo(
    () => new Map(spec.concepts.flatMap((c) => (c.misconceptions ?? []).map((m) => [m.id, m.description] as const))),
    [spec]
  );
  const [phase, setPhase] = useState<Phase>('loading');
  const [item, setItem] = useState<QuizItemPublic | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<QuizAnswerPayload | null>(null);
  const [answers, setAnswers] = useState<QuizAnswerPayload[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const started = useRef(false);

  const request = useCallback(
    async <T,>(path: string, init?: { method: 'POST'; body: unknown }): Promise<T> => {
      const token = await getAccessToken();
      if (!token) throw new Error('Your session expired. Please sign in again.');
      const response = await fetch(`/api/quiz/${classId}${path}`, {
        method: init?.method ?? 'GET',
        headers: { Authorization: `Bearer ${token}`, ...(init ? { 'Content-Type': 'application/json' } : {}) },
        body: init ? JSON.stringify(init.body) : undefined,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error ?? `Request failed (${response.status})`);
      return payload as T;
    },
    [classId, getAccessToken]
  );

  const loadNext = useCallback(
    async (answeredSoFar: number) => {
      setError(null);
      setChosen(null);
      setFeedback(null);
      if (answeredSoFar >= length) {
        setPhase('summary');
        return;
      }
      setPhase('loading');
      try {
        const params = new URLSearchParams({ session: sessionId });
        if (focusConceptId) params.set('concept', focusConceptId);
        const { item: next } = await request<{ item: QuizItemPublic | null }>(`/next?${params}`);
        if (!next) {
          setPhase(answeredSoFar === 0 ? 'empty' : 'summary');
          return;
        }
        setItem(next);
        setPhase('question');
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setPhase(answeredSoFar === 0 ? 'empty' : 'summary');
      }
    },
    [focusConceptId, length, request, sessionId]
  );

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void loadNext(0);
  }, [loadNext]);

  async function submit() {
    if (!item || chosen === null || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = await request<QuizAnswerPayload>('/answer', {
        method: 'POST',
        body: { itemId: item.id, chosenIndex: chosen, sessionId },
      });
      const answer = { ...payload, chosenIndex: typeof payload.chosenIndex === 'number' ? payload.chosenIndex : chosen };
      setFeedback(answer);
      setAnswers((current) => [...current, answer]);
      setPhase('feedback');
      onAnswered(answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  const summary = useMemo(() => {
    const perConcept = new Map<string, { before: number; after: number; correct: number; total: number }>();
    for (const answer of answers) {
      const entry = perConcept.get(answer.conceptId) ?? { before: answer.masteryBefore, after: answer.masteryAfter, correct: 0, total: 0 };
      entry.after = answer.masteryAfter;
      entry.total += 1;
      if (answer.correct) entry.correct += 1;
      perConcept.set(answer.conceptId, entry);
    }
    const last = answers.at(-1)?.mastery ?? {};
    const mastered = [...new Set(answers.flatMap((a) => a.newlyMastered))].filter((id) => last[id]?.status === 'mastered');
    const ready = [...new Set(answers.flatMap((a) => a.newlyReady))].filter((id) => last[id]?.status !== 'mastered');
    const weakest = [...perConcept.entries()].filter(([, e]) => e.correct < e.total).sort((a, b) => a[1].after - b[1].after)[0]?.[0];
    return { perConcept, mastered, ready, askAbout: weakest ?? ready[0] ?? null, correct: answers.filter((a) => a.correct).length };
  }, [answers]);

  const title = focusConceptId ? `Quiz: ${name(focusConceptId)}` : 'Adaptive quiz';

  return (
    <section className="flex min-h-[32rem] flex-col rounded-[24px] border border-stone-200 bg-white/80 p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-700">{title}</p>
          {phase !== 'summary' && phase !== 'empty' && (
            <div className="mt-1 flex items-center gap-2">
              <span className="text-xs text-stone-500">
                Question {Math.min(answers.length + (phase === 'feedback' ? 0 : 1), length)} of {length}
              </span>
              <span className="flex gap-1" aria-hidden>
                {Array.from({ length }, (_, i) => (
                  <span
                    key={i}
                    className={`h-1.5 w-5 rounded-full ${
                      i < answers.length ? (answers[i].correct ? 'bg-emerald-500' : 'bg-rose-400') : 'bg-stone-200'
                    }`}
                  />
                ))}
              </span>
            </div>
          )}
        </div>
        <button type="button" onClick={() => onClose()} className="text-xs text-stone-600 underline hover:text-slate-900">
          {phase === 'summary' || phase === 'empty' ? 'Close quiz' : 'End quiz'}
        </button>
      </div>

      {phase === 'loading' && <p className="text-sm text-stone-600">Choosing a question…</p>}

      {phase === 'empty' && (
        <div className="space-y-3 text-sm text-stone-700">
          <p>
            {error ??
              (focusConceptId
                ? `There are no questions for ${name(focusConceptId)} yet.`
                : 'There are no quiz questions for this class yet.')}
          </p>
          <p className="text-stone-500">Your instructor adds and approves questions in the concept graph editor.</p>
        </div>
      )}

      {(phase === 'question' || phase === 'feedback') && item && (
        <div className="flex flex-1 flex-col">
          <p className="text-xs text-stone-500">{name(item.conceptId)}</p>
          <p className="mt-1 text-base font-medium text-slate-950">{item.stem}</p>
          <fieldset className="mt-4 space-y-2" disabled={phase === 'feedback' || submitting}>
            <legend className="sr-only">Answer options</legend>
            {item.options.map((option, index) => {
              const isChosen = chosen === index;
              const isCorrect = feedback?.correctIndex === index;
              const tone =
                phase === 'feedback'
                  ? isCorrect
                    ? 'border-emerald-500 bg-emerald-50'
                    : isChosen
                      ? 'border-rose-400 bg-rose-50'
                      : 'border-stone-200 bg-white opacity-70'
                  : isChosen
                    ? 'border-sky-600 bg-sky-50'
                    : 'border-stone-200 bg-white hover:border-stone-300';
              return (
                <label key={index} className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-sm ${tone}`}>
                  <input
                    type="radio"
                    name="quiz-option"
                    className="mt-0.5"
                    checked={isChosen}
                    onChange={() => setChosen(index)}
                  />
                  <span className="text-slate-900">{option}</span>
                </label>
              );
            })}
          </fieldset>

          {phase === 'feedback' && feedback && item && (
            <AnswerFeedbackCard
              feedback={feedback}
              options={item.options}
              conceptName={name(feedback.conceptId)}
              misconceptionDescription={feedback.chosenMisconceptionId ? misconceptions.get(feedback.chosenMisconceptionId) ?? null : null}
              names={name}
              onDiscuss={(misconceptionDescription) =>
                onDiscuss(
                  quizDiscussionPrompt({
                    conceptName: name(feedback.conceptId),
                    stem: item.stem,
                    chosenText: item.options[feedback.chosenIndex] ?? '',
                    correctText: item.options[feedback.correctIndex] ?? '',
                    correct: feedback.correct,
                    misconceptionDescription,
                  })
                )
              }
            />
          )}

          {error && <p className="mt-3 text-sm text-rose-700">{error}</p>}

          <div className="mt-auto flex justify-end pt-4">
            {phase === 'question' ? (
              <button
                type="button"
                onClick={() => void submit()}
                disabled={chosen === null || submitting}
                className="rounded-xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
              >
                {submitting ? 'Checking…' : 'Submit'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void loadNext(answers.length)}
                className="rounded-xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white"
              >
                {answers.length >= length ? 'See summary' : 'Next question'}
              </button>
            )}
          </div>
        </div>
      )}

      {phase === 'summary' && (
        <div className="space-y-4 text-sm">
          <p className="text-base font-semibold text-slate-950">
            {summary.correct} of {answers.length} correct
          </p>
          {error && <p className="text-rose-700">{error}</p>}
          {summary.perConcept.size > 0 && (
            <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
              {[...summary.perConcept.entries()].map(([id, entry]) => (
                <li key={id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="text-slate-900">{name(id)}</span>
                  <span className="text-xs text-stone-600">
                    {entry.correct}/{entry.total} · mastery {entry.before.toFixed(2)} → {entry.after.toFixed(2)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {summary.mastered.length > 0 && (
            <p className="rounded-xl bg-emerald-50 px-3 py-2 text-emerald-900 ring-1 ring-emerald-200">
              Newly mastered: {summary.mastered.map(name).join(', ')}
            </p>
          )}
          {summary.ready.length > 0 && (
            <p className="rounded-xl bg-sky-50 px-3 py-2 text-sky-900 ring-1 ring-sky-200">
              Now ready to learn: {summary.ready.map(name).join(', ')}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {summary.askAbout && (
              <button
                type="button"
                onClick={() => onClose(summary.askAbout!)}
                className="rounded-xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white"
              >
                Work on {name(summary.askAbout)} with the tutor
              </button>
            )}
            <button
              type="button"
              onClick={() => onClose()}
              className="rounded-xl border border-stone-300 bg-white px-4 py-2 text-sm text-slate-900"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

interface AnswerFeedbackCardProps {
  feedback: QuizAnswerPayload;
  options: string[];
  conceptName: string;
  misconceptionDescription: string | null;
  names: (id: string) => string;
  onDiscuss: (misconceptionDescription: string | null) => void;
}

/** After an answer: why the choice is wrong (always), why the right answer is right, and a way to discuss it. */
function AnswerFeedbackCard({ feedback, options, conceptName, misconceptionDescription, names, onDiscuss }: AnswerFeedbackCardProps) {
  const view = buildAnswerFeedback({
    correct: feedback.correct,
    chosenIndex: feedback.chosenIndex,
    correctIndex: feedback.correctIndex,
    options,
    optionFeedback: feedback.optionFeedback ?? [],
    explanation: feedback.explanation,
    misconception:
      feedback.chosenMisconceptionId && misconceptionDescription
        ? { id: feedback.chosenMisconceptionId, description: misconceptionDescription }
        : null,
  });
  const choiceHasOwnFeedback = Boolean(feedback.optionFeedback?.[feedback.chosenIndex]);
  const othersWithFeedback = view.review.filter((option) => option.feedback && !option.chosen);

  return (
    <div
      className={`mt-4 space-y-3 rounded-xl px-4 py-3 text-sm ring-1 ${
        feedback.correct ? 'bg-emerald-50 text-emerald-950 ring-emerald-200' : 'bg-rose-50 text-rose-950 ring-rose-200'
      }`}
      role="status"
    >
      <p className="font-semibold">{view.headline}</p>

      {view.whyChosen && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide opacity-75">Why your answer isn’t right</p>
          <p className="mt-0.5">{view.whyChosen}</p>
        </div>
      )}
      {view.misconception && choiceHasOwnFeedback && (
        <p className="rounded-lg bg-white/70 px-3 py-2 text-xs ring-1 ring-rose-200">
          Common misconception: {view.misconception.description}
        </p>
      )}

      {(!feedback.correct || view.whyCorrect) && (
        <div>
          {!feedback.correct && (
            <p className="text-xs font-semibold uppercase tracking-wide opacity-75">The correct answer: {view.correctText}</p>
          )}
          {view.whyCorrect && <p className={feedback.correct ? '' : 'mt-0.5'}>{view.whyCorrect}</p>}
        </div>
      )}

      {feedback.sources.length > 0 && <p className="text-xs opacity-80">See: {feedback.sources.map(sourceLabel).join(' · ')}</p>}

      {othersWithFeedback.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer select-none font-medium">Review the other options</summary>
          <ul className="mt-1.5 space-y-1.5">
            {othersWithFeedback.map((option) => (
              <li key={option.index} className="rounded-lg bg-white/70 px-3 py-2 text-slate-800 ring-1 ring-stone-200">
                <span className="font-medium">{option.correct ? '✓ ' : ''}{option.text}</span>
                <span className="mt-0.5 block text-stone-600">{option.feedback}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="text-xs opacity-80">
        {conceptName}: mastery {Math.round(feedback.masteryBefore * 100)}% → {Math.round(feedback.masteryAfter * 100)}%
        {feedback.newlyMastered.length > 0 && ` · mastered ${feedback.newlyMastered.map(names).join(', ')}`}
        {feedback.newlyReady.length > 0 && ` · now ready: ${feedback.newlyReady.map(names).join(', ')}`}
      </p>

      <button
        type="button"
        onClick={() => onDiscuss(view.misconception?.description ?? null)}
        className={
          feedback.correct
            ? 'rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100'
            : 'rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800'
        }
      >
        {feedback.correct ? 'Go deeper with the tutor' : 'Discuss with tutor'}
      </button>
    </div>
  );
}
