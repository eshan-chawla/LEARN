'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isContentFilter, type ContentFilter } from '@/lib/class-content/order';
import { formatDuration } from '@/lib/class-content/format';
import {
  countByFilter,
  filterContentTree,
  type ContentTree,
  type ContentTreeItem,
  type FilteredTreeSection,
} from '@/lib/class-content/tree';
import { canSplit, navigatorClickAction, sameItem, type ViewerItemRef } from '@/lib/viewer/split';
import { readJsonStorage, readStorage, writeStorage } from '@/lib/viewer/storage';
import { ContentFilterToggle } from '@/components/class-content/ContentFilterToggle';
import { PdfIcon, VideoIcon } from '@/components/class-content/ContentItemCard';

interface ContentNavigatorProps {
  classId: string;
  tree: ContentTree | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  primary: ViewerItemRef;
  split: ViewerItemRef | null;
  /** Plain click: opens beside the main item or becomes the main item (see navigatorClickAction). */
  onActivate: (item: ContentTreeItem) => void;
  /** Explicit "open beside" for items the plain click would navigate to (e.g. a second PDF). */
  onOpenBeside: (item: ContentTreeItem) => void;
  fullPageHref: (item: ContentTreeItem) => string;
  /** Choosing an item to open beside the main one (from the header's Split button). */
  picking?: boolean;
  pickLabel?: string;
  onCancelPick?: () => void;
}

const STATUS_LABEL: Record<string, string> = {
  pending: 'Queued',
  processing: 'Processing',
  failed: 'Failed',
};

function sectionKey(section: { id: string | null }) {
  return section.id ?? 'unassigned';
}

function isBooleanRecord(value: unknown): value is Record<string, boolean> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every((v) => typeof v === 'boolean');
}

function itemMeta(item: ContentTreeItem) {
  const status = STATUS_LABEL[item.status];
  if (item.kind === 'book') return status ?? 'PDF';
  const duration = item.duration ? formatDuration(Math.round(item.duration)) : 'Video';
  return status ? `${duration} · ${status}` : duration;
}

/**
 * The viewer's left panel: every PDF and video in the class by section, with the Content tab's
 * Both / Resources / Videos filter and a title search. Read-only; editing stays in the Content tab.
 */
export function ContentNavigator({
  classId,
  tree,
  loading,
  error,
  onRetry,
  primary,
  split,
  onActivate,
  onOpenBeside,
  fullPageHref,
  picking = false,
  pickLabel = 'an item',
  onCancelPick,
}: ContentNavigatorProps) {
  const filterKey = `smart-learn-navigator-filter:${classId}`;
  const queryKey = `smart-learn-navigator-query:${classId}`;
  const expandedKey = `smart-learn-navigator-expanded:${classId}`;

  const [filter, setFilter] = useState<ContentFilter>(() => {
    const stored = readStorage('local', filterKey);
    return isContentFilter(stored) ? stored : 'all';
  });
  const [query, setQuery] = useState(() => readStorage('session', queryKey) ?? '');
  const [expanded, setExpanded] = useState<Record<string, boolean>>(
    () => readJsonStorage('session', expandedKey, isBooleanRecord) ?? {}
  );
  const currentRowRef = useRef<HTMLDivElement | null>(null);
  const scrolledRef = useRef(false);

  useEffect(() => writeStorage('local', filterKey, filter), [filter, filterKey]);
  useEffect(() => writeStorage('session', queryKey, query || null), [query, queryKey]);
  useEffect(() => writeStorage('session', expandedKey, JSON.stringify(expanded)), [expanded, expandedKey]);

  const counts = useMemo(() => (tree ? countByFilter(tree) : { all: 0, resources: 0, videos: 0 }), [tree]);
  const sections = useMemo(() => (tree ? filterContentTree(tree, filter, query) : []), [tree, filter, query]);
  const searching = query.trim() !== '';
  const narrowing = searching || filter !== 'all';

  // Bring the item being viewed into view once the list first renders.
  useEffect(() => {
    if (scrolledRef.current || !currentRowRef.current) return;
    scrolledRef.current = true;
    currentRowRef.current.scrollIntoView({ block: 'nearest' });
  }, [sections]);

  const holdsCurrent = (section: FilteredTreeSection) =>
    section.items.some((item) => sameItem(item, primary) || sameItem(item, split));
  const isExpanded = (section: FilteredTreeSection) => searching || (expanded[sectionKey(section)] ?? holdsCurrent(section));
  const toggleSection = (section: FilteredTreeSection) =>
    setExpanded((current) => ({ ...current, [sectionKey(section)]: !isExpanded(section) }));

  const renderItem = (item: ContentTreeItem) => {
    const isPrimary = sameItem(item, primary);
    const isSplit = sameItem(item, split);
    const splittable = !isSplit && canSplit(primary, item);
    const action = picking ? (splittable ? 'split' : 'none') : navigatorClickAction(primary, split, item);
    const canOpenBeside = !picking && splittable && action === 'navigate';
    const Icon = item.kind === 'book' ? PdfIcon : VideoIcon;
    const label = isPrimary ? 'Now viewing' : isSplit ? 'Open beside' : itemMeta(item);
    const actionHint = action === 'split' ? 'Opens beside the current item' : action === 'navigate' ? 'Opens here' : undefined;

    return (
      <div
        key={`${item.kind}:${item.id}`}
        ref={isPrimary ? currentRowRef : undefined}
        className={`group relative flex items-stretch rounded-2xl transition ${picking && action === 'none' && !isPrimary ? 'opacity-45' : ''} ${isPrimary ? 'bg-stone-900 text-stone-50 shadow-[0_16px_30px_rgba(28,25,23,0.22)]' : isSplit ? 'bg-sky-50 text-sky-950 ring-1 ring-sky-200' : 'bg-stone-50/80 text-stone-700 hover:bg-white'}`}
      >
        <button
          type="button"
          onClick={() => onActivate(item)}
          disabled={action === 'none'}
          aria-current={isPrimary ? 'page' : undefined}
          title={actionHint ? `${item.title} — ${actionHint}` : item.title}
          className="flex min-w-0 flex-1 items-start gap-3 rounded-2xl px-3 py-2.5 text-left disabled:cursor-default"
        >
          <span
            className={`mt-0.5 inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-xl ${isPrimary ? 'bg-white/15 text-stone-50' : item.kind === 'book' ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' : 'bg-violet-50 text-violet-700 ring-1 ring-violet-200'}`}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{item.title}</span>
            <span className={`mt-0.5 block truncate text-xs ${isPrimary ? 'text-stone-300' : isSplit ? 'text-sky-700' : 'text-stone-500'}`}>
              {label}
            </span>
          </span>
        </button>

        {!isPrimary && (
          <div className="flex flex-shrink-0 items-center gap-1 pr-2 opacity-100 transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
            {canOpenBeside && (
              <button
                type="button"
                onClick={() => onOpenBeside(item)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900"
                aria-label={`Open ${item.title} beside the current item`}
                title="Open beside"
              >
                <SplitIcon />
              </button>
            )}
            <Link
              href={fullPageHref(item)}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition ${isSplit ? 'text-sky-700 hover:bg-sky-100' : 'text-stone-500 hover:bg-stone-200/70 hover:text-stone-900'}`}
              aria-label={`Open ${item.title} full page`}
              title="Open full page"
            >
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5h5v5M19 5l-8 8M10 5H6a1 1 0 00-1 1v12a1 1 0 001 1h12a1 1 0 001-1v-4" />
              </svg>
            </Link>
          </div>
        )}
      </div>
    );
  };

  let body;
  if (!tree && loading) {
    body = (
      <div className="space-y-3 px-1 py-1" aria-hidden="true">
        {[0, 1, 2].map((placeholder) => (
          <div key={placeholder} className="animate-pulse rounded-2xl border border-stone-200/80 bg-white/70 p-4">
            <div className="h-3 w-24 rounded-full bg-stone-200" />
            <div className="mt-3 h-2.5 w-full rounded-full bg-stone-100" />
            <div className="mt-2 h-2.5 w-4/5 rounded-full bg-stone-100" />
          </div>
        ))}
      </div>
    );
  } else if (!tree) {
    body = (
      <div className="rounded-[24px] border border-rose-200 bg-rose-50 px-4 py-4 text-sm text-rose-700">
        <p>{error || 'Could not load this class’s content.'}</p>
        <button type="button" onClick={onRetry} className="mt-2 font-medium underline">
          Try again
        </button>
      </div>
    );
  } else if (counts.all === 0) {
    body = (
      <div className="rounded-[24px] border border-dashed border-stone-200 bg-white/75 px-4 py-5 text-sm leading-6 text-stone-500">
        This class has no PDFs or videos yet.
      </div>
    );
  } else if (sections.length === 0) {
    body = (
      <div className="rounded-[24px] border border-dashed border-stone-200 bg-white/75 px-4 py-5 text-sm leading-6 text-stone-500">
        <p>No {filter === 'videos' ? 'videos' : filter === 'resources' ? 'PDFs' : 'items'} match{searching ? ` “${query.trim()}”` : ''}.</p>
        <button
          type="button"
          onClick={() => {
            setQuery('');
            setFilter('all');
          }}
          className="mt-2 font-medium text-sky-700 hover:underline"
        >
          Clear filters
        </button>
      </div>
    );
  } else {
    body = (
      <div className="space-y-3">
        {sections.map((section) => {
          const open = isExpanded(section);
          const hidden = section.totalCount - section.items.length;
          return (
            <section
              key={sectionKey(section)}
              className="overflow-hidden rounded-[24px] border border-stone-200/80 bg-white/78 shadow-[0_12px_30px_rgba(28,25,23,0.05)]"
            >
              <button
                type="button"
                onClick={() => toggleSection(section)}
                aria-expanded={open}
                disabled={searching}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-white/75 disabled:cursor-default"
              >
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-stone-400">
                    {section.id === null ? 'Not in a module' : 'Module'}
                  </p>
                  <h2 className="mt-0.5 truncate text-sm font-semibold text-stone-800">{section.title}</h2>
                </div>
                <span className="flex flex-shrink-0 items-center gap-2 text-xs text-stone-400">
                  {section.items.length}
                  {!searching && (
                    <svg
                      className={`h-4 w-4 text-stone-500 transition-transform ${open ? 'rotate-90' : 'rotate-0'}`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} d="M9 5l7 7-7 7" />
                    </svg>
                  )}
                </span>
              </button>

              <div className={`grid transition-[grid-template-rows] duration-300 ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
                <div className="overflow-hidden">
                  <div className="space-y-1.5 px-2.5 pb-2.5">
                    {section.items.length > 0 ? (
                      section.items.map(renderItem)
                    ) : (
                      <div className="rounded-2xl border border-dashed border-stone-200 bg-stone-50/70 px-3 py-3 text-sm text-stone-500">
                        Nothing in this module yet.
                      </div>
                    )}
                    {narrowing && hidden > 0 && (
                      <p className="px-2 pt-1 text-xs text-stone-400">{hidden} more hidden by the filter</p>
                    )}
                  </div>
                </div>
              </div>
            </section>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-3 border-b border-stone-200/80 px-4 py-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-stone-500">Class content</p>
        {picking && (
          <div className="flex items-start gap-2 rounded-2xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs leading-5 text-sky-900" role="status">
            <SplitIcon className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
            <p className="min-w-0 flex-1">Choose {pickLabel} to open beside this one.</p>
            {onCancelPick && (
              <button type="button" onClick={onCancelPick} className="font-medium text-sky-700 hover:underline">
                Cancel
              </button>
            )}
          </div>
        )}
        <ContentFilterToggle value={filter} onChange={setFilter} counts={counts} compact />
        <label className="relative block">
          <span className="sr-only">Search PDFs and videos</span>
          <svg
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('');
            }}
            placeholder="Search titles"
            className="w-full rounded-2xl border border-stone-200 bg-white/85 py-2 pl-9 pr-3 text-sm text-stone-800 outline-none transition placeholder:text-stone-400 focus:border-stone-400 focus:bg-white"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">{body}</div>
    </div>
  );
}

export function SplitIcon({ className = 'h-3.5 w-3.5' }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" strokeWidth={1.9} />
      <path strokeLinecap="round" strokeWidth={1.9} d="M12 4.5v15" />
    </svg>
  );
}
