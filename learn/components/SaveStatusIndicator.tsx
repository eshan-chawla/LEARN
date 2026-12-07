import type { SaveStatus } from '@/hooks/useAutosave';

interface SaveStatusIndicatorProps {
  status: SaveStatus;
  error?: string | null;
  /** Edits waiting for the autosave debounce. */
  dirty?: boolean;
}

export function SaveStatusIndicator({ status, error, dirty = false }: SaveStatusIndicatorProps) {
  if (status === 'idle' && !dirty) return null;

  return (
    <div className="flex items-center gap-1.5 text-xs" role="status" aria-live="polite">
      {status === 'saving' && (
        <>
          <svg className="h-3.5 w-3.5 animate-spin text-stone-500" fill="none" viewBox="0 0 24 24" aria-hidden="true">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
          <span className="text-stone-500">Saving…</span>
        </>
      )}

      {status === 'saved' && (
        <>
          <svg className="h-3.5 w-3.5 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
          <span className="text-emerald-700">Saved</span>
        </>
      )}

      {status === 'error' && (
        <>
          <svg className="h-3.5 w-3.5 text-rose-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span className="text-rose-700" title={error || 'Failed to save'}>
            Not saved
          </span>
        </>
      )}

      {status === 'idle' && dirty && <span className="text-stone-400">Unsaved changes</span>}
    </div>
  );
}
