'use client';

import { useEffect, useRef, useState } from 'react';
import type { SaveStatus } from '@/hooks/useAutosave';
import { MarkdownContent } from '@/components/MarkdownContent';
import { SaveStatusIndicator } from '@/components/SaveStatusIndicator';

interface NotesPaneProps {
  value: string;
  onChange: (value: string) => void;
  ready: boolean;
  loading: boolean;
  loadError: string | null;
  status: SaveStatus;
  saveError: string | null;
  hasUnsavedChanges: boolean;
  updatedAt: string | null;
  onSaveNow: () => void;
  onClose?: () => void;
  readOnly?: boolean;
  /** "pane" fills a split-view panel; "page" is the class page's Notes tab. */
  variant?: 'pane' | 'page';
  autoFocus?: boolean;
}

type Mode = 'write' | 'preview';

/** The class note editor: markdown with a preview, saved automatically. */
export function NotesPane({
  value,
  onChange,
  ready,
  loading,
  loadError,
  status,
  saveError,
  hasUnsavedChanges,
  updatedAt,
  onSaveNow,
  onClose,
  readOnly = false,
  variant = 'pane',
  autoFocus = false,
}: NotesPaneProps) {
  const [mode, setMode] = useState<Mode>('write');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const editable = ready && !readOnly;

  useEffect(() => {
    if (autoFocus && editable && mode === 'write') textareaRef.current?.focus({ preventScroll: true });
  }, [autoFocus, editable, mode]);

  const isPane = variant === 'pane';
  const showSaveNow = editable && (hasUnsavedChanges || status === 'error');

  let body;
  if (loadError) {
    body = (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-rose-700">{loadError}</div>
    );
  } else if (!readOnly && (loading || !ready)) {
    body = (
      <div className="flex h-full items-center justify-center">
        <div className="text-center">
          <div className="mx-auto h-7 w-7 animate-spin rounded-full border-b-2 border-stone-700" />
          <p className="mt-3 text-sm text-stone-500">Loading notes…</p>
        </div>
      </div>
    );
  } else if (mode === 'preview') {
    body = (
      <div className="h-full overflow-y-auto px-5 py-4 text-[15px] leading-7 text-stone-800">
        {value.trim() ? (
          <MarkdownContent>{value}</MarkdownContent>
        ) : (
          <p className="text-stone-400">Nothing to preview yet.</p>
        )}
      </div>
    );
  } else {
    body = (
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            onSaveNow();
          }
        }}
        readOnly={!editable}
        placeholder={readOnly ? 'Notes are unavailable for your access level' : 'Write your notes here. Markdown works: # headings, - lists, **bold**…'}
        aria-label="Class notes"
        className="h-full w-full resize-none bg-transparent px-5 py-4 text-[15px] leading-7 text-stone-800 outline-none placeholder:text-stone-400 read-only:bg-stone-50/70"
      />
    );
  }

  return (
    <section
      className={`flex min-h-0 flex-col overflow-hidden rounded-[24px] border border-stone-200/80 bg-white shadow-[0_24px_80px_rgba(28,25,23,0.10)] ${isPane ? 'h-full' : 'h-[32rem]'}`}
      aria-label="Notes"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-stone-200/80 px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-stone-500">Notes</p>
          <p className="truncate text-xs text-stone-400">Private to you · saved automatically</p>
        </div>
        <SaveStatusIndicator status={status} error={saveError} dirty={hasUnsavedChanges} />
        {showSaveNow && (
          <button
            type="button"
            onClick={onSaveNow}
            className="rounded-xl border border-stone-200 px-2.5 py-1 text-xs font-medium text-stone-700 transition hover:bg-stone-100"
            title="Save now (Ctrl/⌘+S)"
          >
            {status === 'error' ? 'Retry' : 'Save now'}
          </button>
        )}
        <div role="group" aria-label="Notes view" className="inline-flex rounded-full border border-stone-200 bg-stone-100/80 p-0.5">
          {(['write', 'preview'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={mode === option}
              onClick={() => setMode(option)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium capitalize transition-colors ${mode === option ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500 hover:text-stone-800'}`}
            >
              {option}
            </button>
          ))}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900"
            aria-label="Close notes"
            title="Close notes"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1">{body}</div>

      {status === 'error' && saveError && (
        <p className="border-t border-rose-100 bg-rose-50 px-4 py-2 text-xs text-rose-700">Couldn’t save: {saveError}</p>
      )}
      {updatedAt && status !== 'error' && (
        <p className="border-t border-stone-100 px-4 py-2 text-xs text-stone-400">Last saved {new Date(updatedAt).toLocaleString()}</p>
      )}
    </section>
  );
}
