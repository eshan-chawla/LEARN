'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { MarkdownContent } from '@/components/MarkdownContent';
import { MasteryMap, readyConcepts } from '@/components/MasteryMap';
import { QuizPanel, type QuizAnswerPayload } from '@/components/QuizPanel';
import type { MasteryView } from '@/lib/tutor/api';
import type { TutorStep } from '@/lib/tutor/pipeline';
import type { TutorAction } from '@/lib/tutor/policy';
import type { ConceptGraphSpec } from '@/lib/tutor/types';

interface TutorMessage {
  role: 'student' | 'tutor';
  content: string;
  rationale?: string[];
  steps?: TutorStep[];
}

interface TutorPanelProps {
  classId: string;
  getAccessToken: () => Promise<string | null>;
}

function focusOf(action: TutorAction | null): string[] {
  if (!action) return [];
  switch (action.type) {
    case 'probe_prerequisite':
    case 'remediate_prerequisite':
      return [action.conceptId, action.prerequisiteId];
    case 'advance':
      return [action.nextConceptId];
    case 'answer':
      return action.conceptId ? [action.conceptId] : [];
    default:
      return [action.conceptId];
  }
}

const ADAPTIVE_QUIZ_LENGTH = 5;
const FOCUSED_QUIZ_LENGTH = 3;
const STATUS_LABEL = { unknown: 'Not assessed', learning: 'Learning', mastered: 'Mastered', misconception: 'Misconception' } as const;

/**
 * Chat with the state-conditioned tutor, or take a multiple-choice quiz, with the live mastery map
 * and per-reply "why". Both feed the same learner model.
 */
export function TutorPanel({ classId, getAccessToken }: TutorPanelProps) {
  const [graph, setGraph] = useState<ConceptGraphSpec | null>(null);
  const [mastery, setMastery] = useState<MasteryView>({});
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [focus, setFocus] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quizCounts, setQuizCounts] = useState<Record<string, number>>({});
  const [quiz, setQuiz] = useState<{ focus: string | null; length: number; key: number } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [pulse, setPulse] = useState<string[]>([]);
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const request = useCallback(
    async (method: 'GET' | 'POST' | 'DELETE', body?: unknown) => {
      const token = await getAccessToken();
      if (!token) throw new Error('Your session expired. Please sign in again.');
      const response = await fetch(`/api/tutor/${classId}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error ?? `Request failed (${response.status})`);
      return payload;
    },
    [classId, getAccessToken]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await request('GET');
      setGraph(payload.graph);
      setMastery(payload.mastery ?? {});
      setMessages(payload.history ?? []);
      if (payload.graph) {
        // Optional: without approved questions (or before migration 07) the quiz just stays hidden.
        const token = await getAccessToken();
        const counts = token
          ? await fetch(`/api/quiz/${classId}`, { headers: { Authorization: `Bearer ${token}` } })
              .then((r) => (r.ok ? r.json() : { counts: {} }))
              .catch(() => ({ counts: {} }))
          : { counts: {} };
        setQuizCounts(counts.counts ?? {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [request, classId, getAccessToken]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => () => {
    if (pulseTimer.current) clearTimeout(pulseTimer.current);
  }, []);

  const names = useMemo(() => new Map((graph?.concepts ?? []).map((c) => [c.id, c.name])), [graph]);
  const totalQuestions = Object.values(quizCounts).reduce((sum, n) => sum + n, 0);

  function handleAnswered(payload: QuizAnswerPayload) {
    setMastery(payload.mastery ?? {});
    setFocus([payload.conceptId]);
    if (payload.newlyMastered.length > 0) {
      setPulse(payload.newlyMastered);
      if (pulseTimer.current) clearTimeout(pulseTimer.current);
      pulseTimer.current = setTimeout(() => setPulse([]), 3000);
    }
  }

  function closeQuiz(askAbout?: string) {
    setQuiz(null);
    if (askAbout) setInput(`Can you help me understand ${names.get(askAbout) ?? askAbout}?`);
  }

  function startQuiz(focusConceptId: string | null) {
    setError(null);
    setQuiz({
      focus: focusConceptId,
      length: focusConceptId ? FOCUSED_QUIZ_LENGTH : ADAPTIVE_QUIZ_LENGTH,
      key: Date.now(),
    });
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    const message = input.trim();
    if (!message || sending) return;
    setInput('');
    setError(null);
    setSending(true);
    setMessages((current) => [...current, { role: 'student', content: message }]);
    try {
      const payload = await request('POST', { message });
      setMessages((current) => [
        ...current,
        { role: 'tutor', content: payload.reply, rationale: payload.rationale, steps: payload.steps },
      ]);
      setMastery(payload.mastery ?? {});
      setFocus(focusOf(payload.action));
    } catch (err) {
      setMessages((current) => current.slice(0, -1));
      setInput(message);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  async function reset() {
    if (!window.confirm('Reset your learner model for this class? Your mastery estimates will start over.')) return;
    try {
      await request('DELETE');
      setFocus([]);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  if (loading) return <p className="text-sm text-stone-600">Loading tutor…</p>;
  if (!graph) {
    return (
      <p className="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-700">
        {error ?? 'This class has no concept graph yet. An instructor can create one from the class page (Concept graph).'}
      </p>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      {quiz ? (
        <QuizPanel
          key={quiz.key}
          classId={classId}
          spec={graph}
          getAccessToken={getAccessToken}
          focusConceptId={quiz.focus}
          length={quiz.length}
          onAnswered={handleAnswered}
          onClose={closeQuiz}
        />
      ) : (
      <section className="flex min-h-[32rem] flex-col rounded-[24px] border border-stone-200 bg-white/80 p-4">
        <div className="flex-1 space-y-4 overflow-y-auto pr-1">
          {messages.length === 0 && (
            <p className="text-sm text-stone-600">
              Ask about any topic from the course, or try answering a question. The tutor tracks what you know and adapts.
            </p>
          )}
          {messages.map((message, index) => (
            <div key={index} className={message.role === 'student' ? 'ml-8' : 'mr-8'}>
              <div
                className={
                  message.role === 'student'
                    ? 'rounded-2xl bg-slate-900 px-4 py-2.5 text-sm text-white'
                    : 'rounded-2xl border border-stone-200 bg-stone-50 px-4 py-2.5 text-sm text-slate-900'
                }
              >
                {message.role === 'tutor' ? <MarkdownContent>{message.content}</MarkdownContent> : message.content}
              </div>
              {message.role === 'tutor' && (message.rationale?.length || message.steps?.length) ? (
                <details className="mt-1 text-xs text-stone-600">
                  <summary className="cursor-pointer select-none">Why this response</summary>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">
                    {message.rationale?.map((line, i) => <li key={`r${i}`}>{line}</li>)}
                    {message.steps?.map((step) => (
                      <li key={step.id} className={step.ok ? '' : 'text-rose-700'}>
                        {step.title}: {step.detail}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          ))}
          {sending && <p className="text-xs text-stone-500">Tutor is thinking…</p>}
        </div>
        {error && <p className="mt-2 text-sm text-rose-700">{error}</p>}
        <form onSubmit={send} className="mt-3 flex gap-2">
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            maxLength={4000}
            placeholder="Ask a question or answer the tutor…"
            className="min-w-0 flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-sky-600 focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="rounded-xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
          >
            Send
          </button>
        </form>
      </section>
      )}

      <section className="min-w-0">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900">Your mastery map</h2>
          <div className="flex items-center gap-3">
            {totalQuestions > 0 && (
              <button
                type="button"
                onClick={() => startQuiz(null)}
                disabled={Boolean(quiz)}
                className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
              >
                Quiz me
              </button>
            )}
            <button onClick={reset} disabled={Boolean(quiz)} className="text-xs text-stone-600 underline hover:text-slate-900 disabled:opacity-40">
              Reset
            </button>
          </div>
        </div>
        <MasteryMap
          spec={graph}
          mastery={mastery}
          highlight={focus}
          pulse={pulse}
          selected={selected}
          onConceptClick={(id) => setSelected((current) => (current === id ? null : id))}
        />
        {selected && names.has(selected) && (
          <ConceptCard
            name={names.get(selected)!}
            view={mastery[selected]}
            ready={readyConcepts(graph, mastery).has(selected)}
            prerequisites={graph.edges.filter((e) => e.to === selected).map((e) => ({
              name: names.get(e.from) ?? e.from,
              mastered: mastery[e.from]?.status === 'mastered',
            }))}
            questionCount={quizCounts[selected] ?? 0}
            quizBusy={Boolean(quiz)}
            onQuiz={() => startQuiz(selected)}
            onAsk={() => {
              setQuiz(null);
              setInput(`Can you explain ${names.get(selected)}?`);
            }}
            onClose={() => setSelected(null)}
          />
        )}
      </section>
    </div>
  );
}

interface ConceptCardProps {
  name: string;
  view: MasteryView[string] | undefined;
  ready: boolean;
  prerequisites: Array<{ name: string; mastered: boolean }>;
  questionCount: number;
  quizBusy: boolean;
  onQuiz: () => void;
  onAsk: () => void;
  onClose: () => void;
}

/** Details for the concept clicked in the map, with "Quiz me on …" and "Ask the tutor". */
function ConceptCard({ name, view, ready, prerequisites, questionCount, quizBusy, onQuiz, onAsk, onClose }: ConceptCardProps) {
  const status = view?.status ?? 'unknown';
  return (
    <div className="mt-3 rounded-2xl border border-stone-200 bg-white p-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-slate-950">{name}</p>
          <p className="mt-0.5 text-xs text-stone-600">
            {STATUS_LABEL[status]} · mastery {(view?.mastery ?? 0).toFixed(2)}
            {ready && status !== 'misconception' ? ' · ready to learn' : ''}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="text-stone-400 hover:text-slate-900">
          ×
        </button>
      </div>
      {prerequisites.length > 0 && (
        <p className="mt-2 text-xs text-stone-600">
          Builds on:{' '}
          {prerequisites.map((p, i) => (
            <span key={p.name}>
              {i > 0 && ', '}
              <span className={p.mastered ? 'text-emerald-700' : ''}>
                {p.name}
                {p.mastered ? ' ✓' : ''}
              </span>
            </span>
          ))}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onQuiz}
          disabled={questionCount === 0 || quizBusy}
          className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
        >
          {questionCount === 0 ? 'No questions yet' : `Quiz me on ${name}`}
        </button>
        <button type="button" onClick={onAsk} className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs text-slate-900">
          Ask the tutor
        </button>
      </div>
    </div>
  );
}
