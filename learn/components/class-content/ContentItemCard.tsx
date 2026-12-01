'use client';

import Link from 'next/link';
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import type { ContentKind } from '@/lib/class-content/order';

export type ProcessingStatus = 'pending' | 'processing' | 'completed' | 'failed';

export const videoStatusStyles: Record<ProcessingStatus, { label: string; className: string; icon: ReactNode }> = {
  pending: {
    label: 'Queued',
    className: 'bg-stone-100 text-stone-700',
    icon: (
      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  },
  processing: {
    label: 'Processing',
    className: 'bg-sky-100 text-sky-700',
    icon: (
      <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
      </svg>
    ),
  },
  completed: {
    label: 'Ready',
    className: 'bg-emerald-100 text-emerald-700',
    icon: (
      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
      </svg>
    ),
  },
  failed: {
    label: 'Failed',
    className: 'bg-red-100 text-red-700',
    icon: (
      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
      </svg>
    ),
  },
};

export function VideoStatusBadge({ status }: { status: ProcessingStatus }) {
  const style = videoStatusStyles[status] ?? videoStatusStyles.pending;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${style.className}`}>
      {style.icon}
      {style.label}
    </span>
  );
}

export function PdfIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
    </svg>
  );
}

export function VideoIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
    </svg>
  );
}

const KIND_CHIP: Record<ContentKind, { label: string; className: string }> = {
  book: { label: 'PDF', className: 'bg-amber-50 text-amber-800 ring-amber-200' },
  video: { label: 'Video', className: 'bg-violet-50 text-violet-800 ring-violet-200' },
};

interface ContentItemCardProps {
  kind: ContentKind;
  itemKey: string;
  title: string;
  href: string;
  /** Status badge, size/duration and upload date. */
  meta: ReactNode;
  canEdit: boolean;
  /** Shows the drag handle (editors; videos only once migration 09 is applied). */
  canDrag: boolean;
  editing: boolean;
  titleDraft: string;
  onTitleDraftChange: (value: string) => void;
  onStartEdit: () => void;
  onCommitEdit: () => void;
  onCancelEdit: () => void;
  onHandleDragStart: (event: ReactDragEvent<HTMLElement>) => void;
  menuDisabled: boolean;
  onOpenMenu: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}

/** One PDF or video row inside a section. Drag/drop wiring lives in the parent. */
export function ContentItemCard(props: ContentItemCardProps) {
  const chip = KIND_CHIP[props.kind];
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-3">
          {props.canDrag && (
            <div
              draggable
              onDragStart={(event) => {
                event.stopPropagation();
                props.onHandleDragStart(event);
              }}
              className="inline-flex select-none items-center gap-2 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs font-medium text-stone-500 shadow-sm"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h.01M8 12h.01M8 17h.01M16 7h.01M16 12h.01M16 17h.01" />
              </svg>
              Drag
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${chip.className}`}>
                {props.kind === 'book' ? <PdfIcon className="h-3.5 w-3.5" /> : <VideoIcon className="h-3.5 w-3.5" />}
                {chip.label}
              </span>
              {props.editing ? (
                <input
                  value={props.titleDraft}
                  onChange={(event) => props.onTitleDraftChange(event.target.value)}
                  onClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      props.onCommitEdit();
                    }
                    if (event.key === 'Escape') props.onCancelEdit();
                  }}
                  onBlur={() => (props.titleDraft.trim() ? props.onCommitEdit() : props.onCancelEdit())}
                  autoFocus
                  aria-label="Title"
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-semibold text-slate-950 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => props.canEdit && props.onStartEdit()}
                  className="inline-flex min-w-0 items-center gap-2 truncate text-left text-base font-semibold text-slate-950"
                >
                  <span className="truncate">{props.title}</span>
                  {props.canEdit && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-500">
                      <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536M9 11l6.768-6.768a2.5 2.5 0 113.536 3.536L12.536 14.536A2 2 0 0111.122 15H8v-3.122A2 2 0 018.586 10.708z" />
                      </svg>
                      Edit
                    </span>
                  )}
                </button>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-stone-600">{props.meta}</div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Link
          href={props.href}
          className="rounded-xl bg-slate-950 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
        >
          Open
        </Link>
        {props.canEdit && (
          <button
            type="button"
            onClick={props.onOpenMenu}
            data-content-menu-trigger={props.itemKey}
            disabled={props.menuDisabled}
            className="rounded-xl border border-stone-300 bg-white p-2 text-stone-500 transition hover:border-stone-400 hover:bg-stone-50 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            aria-label={`Open actions for ${props.title}`}
          >
            <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M10 6a1.5 1.5 0 110-3 1.5 1.5 0 010 3zm0 5.5a1.5 1.5 0 110-3 1.5 1.5 0 010 3zm0 5.5a1.5 1.5 0 110-3 1.5 1.5 0 010 3z" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
