'use client';

import Link from 'next/link';
import type { Ref } from 'react';
import { useViewerSource } from '@/hooks/useViewerSource';
import type { SplitTarget } from '@/lib/viewer/split';
import { PdfIcon, VideoIcon } from '@/components/class-content/ContentItemCard';
import { PdfPane } from '@/components/viewer/PdfPane';
import { VideoPane, type ViewerPaneHandle } from '@/components/viewer/VideoPane';

interface SplitItemPaneProps {
  target: SplitTarget;
  userId: string | null;
  /** Title from the class content list, shown while the item loads. */
  fallbackTitle: string | null;
  fullPageHref: string;
  onSwap: () => void;
  onClose: () => void;
  ref?: Ref<ViewerPaneHandle>;
}

const TOOL_BUTTON =
  'inline-flex h-8 w-8 items-center justify-center rounded-xl text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900';

/** The PDF or video open beside the main item, with its own small toolbar. */
export function SplitItemPane({ target, userId, fallbackTitle, fullPageHref, onSwap, onClose, ref }: SplitItemPaneProps) {
  const { source, error, loading, reload } = useViewerSource(target, userId);
  const title = source?.title ?? fallbackTitle ?? (target.kind === 'book' ? 'PDF' : 'Video');
  const Icon = target.kind === 'book' ? PdfIcon : VideoIcon;

  let body;
  if (source) {
    body =
      source.kind === 'book' ? (
        <PdfPane ref={ref} pdfUrl={source.url} title={source.title} initialPage={target.page} />
      ) : (
        <VideoPane ref={ref} src={source.url} title={source.title} startAt={target.seconds} />
      );
  } else if (error && !loading) {
    body = (
      <div className="flex h-full items-center justify-center rounded-[24px] border border-stone-200 bg-white/85 p-6 text-center">
        <div>
          <p className="text-sm text-stone-600">{error}</p>
          <button
            type="button"
            onClick={() => void reload()}
            className="mt-3 rounded-2xl bg-stone-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-stone-800"
          >
            Retry
          </button>
        </div>
      </div>
    );
  } else {
    body = (
      <div className="flex h-full items-center justify-center rounded-[24px] border border-stone-200 bg-white/70">
        <div className="h-7 w-7 animate-spin rounded-full border-b-2 border-stone-700" aria-label="Loading" />
      </div>
    );
  }

  return (
    <section className="flex h-full min-h-0 flex-col gap-2" aria-label={`${title} (beside)`}>
      <div className="flex items-center gap-2 px-1">
        <span
          className={`inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-xl ${target.kind === 'book' ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' : 'bg-violet-50 text-violet-700 ring-1 ring-violet-200'}`}
        >
          <Icon className="h-3.5 w-3.5" />
        </span>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-stone-800" title={title}>
          {title}
        </p>
        <button type="button" onClick={onSwap} className={TOOL_BUTTON} aria-label="Swap sides" title="Swap sides">
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} d="M7 7h11m0 0l-3-3m3 3l-3 3M17 17H6m0 0l3-3m-3 3l3 3" />
          </svg>
        </button>
        <Link href={fullPageHref} className={TOOL_BUTTON} aria-label="Open full page" title="Open full page">
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} d="M14 5h5v5M19 5l-8 8M10 5H6a1 1 0 00-1 1v12a1 1 0 001 1h12a1 1 0 001-1v-4" />
          </svg>
        </Link>
        <button type="button" onClick={onClose} className={TOOL_BUTTON} aria-label="Close split" title="Close">
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
      <div className="min-h-0 flex-1">{body}</div>
    </section>
  );
}
