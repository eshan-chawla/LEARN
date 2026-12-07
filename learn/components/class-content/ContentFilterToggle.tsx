'use client';

import type { ContentFilter } from '@/lib/class-content/order';
import { FILTER_OPTIONS } from '@/lib/class-content/tree';
import { PdfIcon, VideoIcon } from '@/components/class-content/ContentItemCard';

interface ContentFilterToggleProps {
  value: ContentFilter;
  onChange: (value: ContentFilter) => void;
  counts: Record<ContentFilter, number>;
  /** Smaller pills for narrow panels. */
  compact?: boolean;
  className?: string;
}

/** The Both / Resources / Videos pill used by the class Content tab and the viewer navigator. */
export function ContentFilterToggle({ value, onChange, counts, compact = false, className = '' }: ContentFilterToggleProps) {
  return (
    <div
      role="group"
      aria-label="Filter content"
      className={`inline-flex w-fit rounded-full border border-stone-200 bg-stone-100/80 p-1 ${className}`}
    >
      {FILTER_OPTIONS.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`inline-flex items-center gap-1.5 rounded-full font-medium transition-colors ${compact ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm'} ${active ? 'bg-white text-slate-950 shadow-sm' : 'text-stone-600 hover:text-slate-900'}`}
          >
            {option.value === 'resources' && <PdfIcon className="h-3.5 w-3.5" />}
            {option.value === 'videos' && <VideoIcon className="h-3.5 w-3.5" />}
            {option.label}
            <span className={`rounded-full px-1.5 text-xs ${active ? 'bg-stone-100 text-stone-600' : 'text-stone-400'}`}>
              {counts[option.value]}
            </span>
          </button>
        );
      })}
    </div>
  );
}
