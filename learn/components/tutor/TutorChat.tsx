'use client';

import { forwardRef, useEffect, useRef, type FormEvent, type KeyboardEvent } from 'react';
import { MarkdownContent } from '@/components/MarkdownContent';
import type { TutorStep } from '@/lib/tutor/pipeline';

export interface TutorMessage {
  role: 'student' | 'tutor';
  content: string;
  rationale?: string[];
  steps?: TutorStep[];
}

interface TutorChatProps {
  messages: TutorMessage[];
  input: string;
  onInputChange: (value: string) => void;
  onSend: () => void;
  sending: boolean;
  error: string | null;
  /** Set when "Discuss with tutor" / "Learn with tutor" drafted the message in the input. */
  drafted: boolean;
  suggestions: Array<{ label: string; onClick: () => void }>;
}

/** The tutor conversation. Enter sends, Shift+Enter adds a line; drafted messages can be edited first. */
export const TutorChat = forwardRef<HTMLTextAreaElement, TutorChatProps>(function TutorChat(
  { messages, input, onInputChange, onSend, sending, error, drafted, suggestions },
  inputRef
) {
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, sending]);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSend();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onSend();
    }
  }

  return (
    <div className="flex min-h-[30rem] flex-1 flex-col">
      <div className="max-h-[60vh] min-h-[18rem] flex-1 space-y-4 overflow-y-auto pr-1">
        {messages.length === 0 && (
          <div className="space-y-3 text-sm text-stone-600">
            <p>
              Ask about anything in the course, or pick a concept on the right. The tutor checks what you already know and adapts its
              explanations to you.
            </p>
            {suggestions.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion.label}
                    type="button"
                    onClick={suggestion.onClick}
                    className="rounded-full border border-stone-300 bg-white px-3 py-1.5 text-xs text-slate-800 hover:bg-stone-50"
                  >
                    {suggestion.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {messages.map((message, index) => (
          <div key={index} className={message.role === 'student' ? 'ml-8' : 'mr-8'}>
            <div
              className={
                message.role === 'student'
                  ? 'whitespace-pre-wrap rounded-2xl bg-slate-900 px-4 py-2.5 text-sm text-white'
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
        <div ref={endRef} />
      </div>
      {error && <p className="mt-2 text-sm text-rose-700">{error}</p>}
      <form onSubmit={submit} className="mt-3 space-y-1.5">
        {drafted && input.trim() && (
          <p className="text-xs text-sky-800">We drafted this message for you. Edit it if you like, then press Send.</p>
        )}
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(event) => onInputChange(event.target.value)}
            onKeyDown={onKeyDown}
            maxLength={4000}
            rows={drafted && input.length > 120 ? 4 : 2}
            placeholder="Ask a question or answer the tutor…"
            aria-label="Message the tutor"
            className={`min-w-0 flex-1 resize-y rounded-xl border bg-white px-3 py-2 text-sm focus:outline-none ${
              drafted && input.trim() ? 'border-sky-400 ring-2 ring-sky-100' : 'border-stone-300 focus:border-sky-600'
            }`}
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="rounded-xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
          >
            Send
          </button>
        </div>
      </form>
    </div>
  );
});
