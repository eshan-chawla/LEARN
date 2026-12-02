'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MasteryMap } from '@/components/MasteryMap';
import { QuizPanel, type QuizAnswerPayload } from '@/components/QuizPanel';
import { ConceptDetail } from '@/components/tutor/ConceptDetail';
import { ConceptPath } from '@/components/tutor/ConceptPath';
import { LearningProgress } from '@/components/tutor/LearningProgress';
import { TutorChat, type TutorMessage } from '@/components/tutor/TutorChat';
import type { MasteryView } from '@/lib/tutor/api';
import { learnConceptPrompt, misconceptionDiscussionPrompt } from '@/lib/tutor/discuss';
import { dependentsOf, learningPath, prerequisitesOf } from '@/lib/tutor/learning-path';
import type { TutorAction } from '@/lib/tutor/policy';
import type { ConceptGraphSpec } from '@/lib/tutor/types';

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
const VIEW_STORAGE_KEY = 'learn-tutor-concepts-view';
type ConceptsView = 'path' | 'map';

function readConceptsView(): ConceptsView {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === 'map' ? 'map' : 'path';
  } catch {
    return 'path';
  }
}

/**
 * The student's learning workspace: progress and the learning path, a concept card with what to do
 * next, and the tutor chat / quiz. Chat and quiz feed the same learner model; "Discuss with tutor"
 * moves from a quiz answer or a suspected misconception into the chat with a drafted message.
 */
export function TutorPanel({ classId, getAccessToken }: TutorPanelProps) {
  const [graph, setGraph] = useState<ConceptGraphSpec | null>(null);
  const [mastery, setMastery] = useState<MasteryView>({});
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [focus, setFocus] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [drafted, setDrafted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quizCounts, setQuizCounts] = useState<Record<string, number>>({});
  const [quiz, setQuiz] = useState<{ focus: string | null; length: number; key: number } | null>(null);
  const [workspace, setWorkspace] = useState<'chat' | 'quiz'>('chat');
  const [selected, setSelected] = useState<string | null>(null);
  const [conceptsView, setConceptsView] = useState<ConceptsView>('path');
  const [pulse, setPulse] = useState<string[]>([]);
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const workspaceRef = useRef<HTMLElement | null>(null);

  useEffect(() => setConceptsView(readConceptsView()), []);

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

  const names = useMemo(() => new Map((graph?.concepts ?? []).map((c) => [c.id, c.name || c.id])), [graph]);
  const path = useMemo(() => (graph ? learningPath(graph, mastery, quizCounts) : null), [graph, mastery, quizCounts]);
  const totalQuestions = Object.values(quizCounts).reduce((sum, n) => sum + n, 0);
  const isMastered = (id: string) => mastery[id]?.status === 'mastered';

  /** Puts a message in the chat input for the student to review and send. */
  function draft(message: string) {
    setInput(message);
    setDrafted(true);
    setWorkspace('chat');
    setError(null);
    requestAnimationFrame(() => {
      workspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const element = inputRef.current;
      if (element) {
        element.focus();
        element.setSelectionRange(element.value.length, element.value.length);
      }
    });
  }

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
    setWorkspace('chat');
    if (askAbout) {
      draft(learnConceptPrompt({ conceptName: names.get(askAbout) ?? askAbout, prerequisiteNames: graph ? prerequisitesOf(graph, askAbout).map((id) => names.get(id) ?? id) : [] }));
    }
  }

  function startQuiz(focusConceptId: string | null) {
    setError(null);
    setQuiz({ focus: focusConceptId, length: focusConceptId ? FOCUSED_QUIZ_LENGTH : ADAPTIVE_QUIZ_LENGTH, key: Date.now() });
    setWorkspace('quiz');
    requestAnimationFrame(() => workspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  async function send() {
    const message = input.trim();
    if (!message || sending) return;
    setInput('');
    setDrafted(false);
    setError(null);
    setSending(true);
    setMessages((current) => [...current, { role: 'student', content: message }]);
    try {
      const payload = await request('POST', { message });
      setMessages((current) => [...current, { role: 'tutor', content: payload.reply, rationale: payload.rationale, steps: payload.steps }]);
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
    if (!window.confirm('Reset your progress for this class? Your mastery estimates will start over.')) return;
    try {
      await request('DELETE');
      setFocus([]);
      setSelected(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function changeConceptsView(next: ConceptsView) {
    setConceptsView(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // Remembering the view is a convenience only.
    }
  }

  if (loading) return <p className="text-sm text-stone-600">Loading your learning workspace…</p>;
  if (!graph || !path) {
    return (
      <p className="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-700">
        {error ?? 'This class has no concept graph yet. An instructor can create one from the class page (Concept graph).'}
      </p>
    );
  }

  const selectedConcept = selected ? graph.concepts.find((c) => c.id === selected) ?? null : null;
  const recommended = path.recommended;
  const suggestions = [
    recommended && {
      label: `Teach me ${names.get(recommended)}`,
      onClick: () => draft(learnConceptPrompt({ conceptName: names.get(recommended) ?? recommended, prerequisiteNames: prerequisitesOf(graph, recommended).map((id) => names.get(id) ?? id) })),
    },
    { label: 'What should I learn next?', onClick: () => draft('Based on what I know so far, what should I learn next, and why?') },
    totalQuestions > 0 && { label: 'Quiz me', onClick: () => startQuiz(null) },
  ].filter(Boolean) as Array<{ label: string; onClick: () => void }>;

  return (
    <div className="space-y-6">
      <LearningProgress
        path={path}
        recommendedName={recommended ? names.get(recommended) ?? recommended : null}
        totalQuestions={totalQuestions}
        quizBusy={Boolean(quiz)}
        onContinue={() => recommended && setSelected(recommended)}
        onQuiz={() => startQuiz(null)}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section ref={workspaceRef} className="flex min-w-0 scroll-mt-4 flex-col rounded-[24px] border border-stone-200 bg-white/80 p-4">
          <div className="mb-3 flex items-center gap-1 border-b border-stone-200 pb-2" role="tablist" aria-label="Workspace">
            <WorkspaceTab active={workspace === 'chat'} onClick={() => setWorkspace('chat')}>
              Tutor chat
            </WorkspaceTab>
            {quiz && (
              <WorkspaceTab active={workspace === 'quiz'} onClick={() => setWorkspace('quiz')}>
                {quiz.focus ? `Quiz: ${names.get(quiz.focus) ?? quiz.focus}` : 'Quiz'}
              </WorkspaceTab>
            )}
            <button onClick={reset} className="ml-auto text-xs text-stone-500 underline hover:text-slate-900">
              Reset progress
            </button>
          </div>

          {quiz && workspace === 'chat' && (
            <div className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-sky-50 px-3 py-2 text-xs text-sky-900 ring-1 ring-sky-200">
              <span>Your quiz is paused. You can come back to it any time.</span>
              <button type="button" onClick={() => setWorkspace('quiz')} className="font-semibold underline">
                Back to quiz
              </button>
            </div>
          )}

          <div className={workspace === 'chat' ? 'flex flex-1 flex-col' : 'hidden'}>
            <TutorChat
              ref={inputRef}
              messages={messages}
              input={input}
              onInputChange={(value) => {
                setInput(value);
                if (!value.trim()) setDrafted(false);
              }}
              onSend={() => void send()}
              sending={sending}
              error={error}
              drafted={drafted}
              suggestions={suggestions}
            />
          </div>
          {quiz && (
            <div className={workspace === 'quiz' ? 'flex flex-1 flex-col' : 'hidden'}>
              <QuizPanel
                key={quiz.key}
                classId={classId}
                spec={graph}
                getAccessToken={getAccessToken}
                focusConceptId={quiz.focus}
                length={quiz.length}
                onAnswered={handleAnswered}
                onClose={closeQuiz}
                onDiscuss={draft}
              />
            </div>
          )}
        </section>

        <aside className="min-w-0 space-y-4">
          {selectedConcept && (
            <ConceptDetail
              concept={selectedConcept}
              view={mastery[selectedConcept.id]}
              ready={path.groups.next.some((entry) => entry.id === selectedConcept.id)}
              prerequisites={prerequisitesOf(graph, selectedConcept.id).map((id) => ({ id, name: names.get(id) ?? id, mastered: isMastered(id) }))}
              unlocks={dependentsOf(graph, selectedConcept.id).map((id) => ({ id, name: names.get(id) ?? id, mastered: isMastered(id) }))}
              questionCount={quizCounts[selectedConcept.id] ?? 0}
              quizBusy={Boolean(quiz)}
              onSelect={setSelected}
              onLearn={() =>
                draft(
                  learnConceptPrompt({
                    conceptName: selectedConcept.name || selectedConcept.id,
                    prerequisiteNames: prerequisitesOf(graph, selectedConcept.id).map((id) => names.get(id) ?? id),
                  })
                )
              }
              onPractice={() => startQuiz(selectedConcept.id)}
              onDiscussMisconception={(description) =>
                draft(misconceptionDiscussionPrompt({ conceptName: selectedConcept.name || selectedConcept.id, description }))
              }
              onClose={() => setSelected(null)}
            />
          )}

          <section className="rounded-[24px] border border-stone-200 bg-white/80 p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900">Concepts</h2>
              <div className="flex rounded-lg bg-stone-100 p-0.5 text-xs" role="group" aria-label="Concepts view">
                {(['path', 'map'] as const).map((view) => (
                  <button
                    key={view}
                    type="button"
                    aria-pressed={conceptsView === view}
                    onClick={() => changeConceptsView(view)}
                    className={`rounded-md px-2.5 py-1 ${conceptsView === view ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-stone-600'}`}
                  >
                    {view === 'path' ? 'Learning path' : 'Map'}
                  </button>
                ))}
              </div>
            </div>
            {conceptsView === 'path' ? (
              <ConceptPath path={path} selected={selected} onSelect={setSelected} />
            ) : (
              <MasteryMap
                spec={graph}
                mastery={mastery}
                highlight={focus}
                pulse={pulse}
                selected={selected}
                onConceptClick={(id) => setSelected((current) => (current === id ? null : id))}
              />
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function WorkspaceTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`rounded-lg px-3 py-1.5 text-sm ${active ? 'bg-slate-900 font-semibold text-white' : 'text-stone-600 hover:bg-stone-100'}`}
    >
      {children}
    </button>
  );
}
