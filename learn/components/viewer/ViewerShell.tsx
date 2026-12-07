'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { BookAskAIPanel, type AskAiSourceTarget } from '@/components/BookAskAIPanel';
import { ContentNavigator } from '@/components/viewer/ContentNavigator';
import { NavigatorDrawer } from '@/components/viewer/NavigatorDrawer';
import { NotesPane } from '@/components/viewer/NotesPane';
import { PdfPane } from '@/components/viewer/PdfPane';
import { SplitItemPane } from '@/components/viewer/SplitItemPane';
import { SplitLayout } from '@/components/viewer/SplitLayout';
import { VideoPane, type ViewerPaneHandle } from '@/components/viewer/VideoPane';
import { ViewerHeader } from '@/components/viewer/ViewerHeader';
import { useAskAiPanelWidth } from '@/hooks/useAskAiPanelWidth';
import { useClassContent } from '@/hooks/useClassContent';
import { useClassNote } from '@/hooks/useClassNote';
import { DESKTOP_QUERY, useMediaQuery } from '@/hooks/useMediaQuery';
import { useViewerSource } from '@/hooks/useViewerSource';
import type { ContentKind } from '@/lib/class-content/order';
import { findTreeItem, moduleBookIds, pdfSourceMeta, type ContentTreeItem } from '@/lib/class-content/tree';
import {
  canSplit,
  navigatorClickAction,
  parseSplit,
  sameItem,
  viewerHref,
  writeSplitParams,
  type SplitTarget,
  type ViewerItemRef,
} from '@/lib/viewer/split';
import { readStorage, writeStorage } from '@/lib/viewer/storage';
import { parsePageParam, parseTimestampParam } from '@/lib/viewer/timestamp';

interface ViewerShellProps {
  kind: ContentKind;
  id: string;
  slug: string;
}

const NOTES_OPEN_PREFIX = 'smart-learn-viewer-notes-open';
const ASK_AI_OPEN_PREFIX = 'smart-learn-book-ask-ai-open';
/** Before split view, Notes and Ask AI shared one right panel, stored as a single mode. */
const LEGACY_PANEL_MODE_PREFIX = 'smart-learn-book-right-panel-mode';
const NAVIGATOR_OPEN_KEY = 'smart-learn-viewer-navigator-open';

const PAGE_BACKGROUND = 'bg-[linear-gradient(180deg,rgba(246,243,237,0.94),rgba(240,236,229,0.98))]';

interface PanelState {
  notes: boolean;
  askAi: boolean;
}

function initialPanels(slug: string, askAiFromLink: boolean): PanelState {
  const notes = readStorage('session', `${NOTES_OPEN_PREFIX}:${slug}`);
  const legacyMode = readStorage('session', `${LEGACY_PANEL_MODE_PREFIX}:${slug}`);
  return {
    notes: notes !== null ? notes === 'true' : legacyMode === 'notes',
    askAi: askAiFromLink || readStorage('session', `${ASK_AI_OPEN_PREFIX}:${slug}`) === 'true' || legacyMode === 'ask-ai',
  };
}

/** Replaces the current URL's query in place: no navigation, so nothing on the page remounts. */
function replaceSearchParams(mutate: (params: URLSearchParams) => void) {
  const url = new URL(window.location.href);
  mutate(url.searchParams);
  const query = url.searchParams.toString();
  window.history.replaceState(null, '', `${url.pathname}${query ? `?${query}` : ''}${url.hash}`);
}

function positionFor(kind: ContentKind, position: number | null) {
  return { page: kind === 'book' ? position : null, seconds: kind === 'video' ? position : null };
}

/**
 * The full-screen class viewer for one PDF or video: class content navigator on the left, the item
 * (optionally split with a second PDF/video and the class notes), and Ask AI on the right.
 */
export function ViewerShell({ kind, id, slug }: ViewerShellProps) {
  const auth = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const userId = auth.user?.id ?? null;
  const primary = useMemo<ViewerItemRef>(() => ({ kind, id }), [kind, id]);

  const { source, error, loading: sourceLoading, reload } = useViewerSource(primary, userId);
  const classId = source?.classId ?? null;
  const classSlug = source?.classSlug || slug;
  const content = useClassContent(classId);
  const tree = content.tree;
  const note = useClassNote({ classId, userId });

  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const [desktopNavigatorOpen, setDesktopNavigatorOpen] = useState(() => readStorage('local', NAVIGATOR_OPEN_KEY) !== 'false');
  const [mobileNavigatorOpen, setMobileNavigatorOpen] = useState(false);
  const navigatorOpen = isDesktop ? desktopNavigatorOpen : mobileNavigatorOpen;

  const [panels, setPanels] = useState<PanelState>(() => initialPanels(slug, searchParams?.get('ask-ai') === 'open'));
  const [split, setSplit] = useState<SplitTarget | null>(() => parseSplit(searchParams, primary));
  const [picking, setPicking] = useState(false);
  const [initialPosition] = useState(() =>
    kind === 'book'
      ? parsePageParam(searchParams?.get('page'))
      : parseTimestampParam(searchParams?.get('t')) ?? parseTimestampParam(searchParams?.get('timestamp'))
  );

  const layoutRef = useRef<HTMLDivElement | null>(null);
  const primaryPaneRef = useRef<ViewerPaneHandle | null>(null);
  const splitPaneRef = useRef<ViewerPaneHandle | null>(null);
  const askAiWidth = useAskAiPanelWidth(layoutRef);

  useEffect(() => {
    if (!auth.loading && !auth.user) router.push('/signin');
  }, [auth.loading, auth.user, router]);

  useEffect(() => {
    writeStorage('session', `${NOTES_OPEN_PREFIX}:${slug}`, String(panels.notes));
    writeStorage('session', `${ASK_AI_OPEN_PREFIX}:${slug}`, String(panels.askAi));
    writeStorage('session', `${LEGACY_PANEL_MODE_PREFIX}:${slug}`, null);
  }, [panels, slug]);

  // `?ask-ai=open` (from an Ask AI citation link) opens the panel once; drop it so later URL
  // updates (split view) don't keep reopening it.
  useEffect(() => {
    if (new URL(window.location.href).searchParams.has('ask-ai')) {
      replaceSearchParams((params) => params.delete('ask-ai'));
    }
  }, []);

  useEffect(() => {
    if (!picking) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPicking(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [picking]);

  const setNavigatorOpen = useCallback(
    (open: boolean) => {
      if (isDesktop) {
        setDesktopNavigatorOpen(open);
        writeStorage('local', NAVIGATOR_OPEN_KEY, String(open));
      } else {
        setMobileNavigatorOpen(open);
      }
      if (!open) setPicking(false);
    },
    [isDesktop]
  );

  const changeSplit = useCallback((next: SplitTarget | null) => {
    setSplit(next);
    setPicking(false);
    replaceSearchParams((params) => writeSplitParams(params, next));
  }, []);

  /** The split item with where it is now, for links that should reopen it in the same place. */
  const liveSplit = useCallback((): SplitTarget | null => {
    if (!split) return null;
    const position = splitPaneRef.current?.getPosition() ?? null;
    return position === null ? split : { ...split, ...positionFor(split.kind, position) };
  }, [split]);

  const openBeside = useCallback(
    (item: ViewerItemRef, position: { page?: number | null; seconds?: number | null } = {}) => {
      if (!canSplit(primary, item)) return false;
      if (sameItem(split, item)) {
        const target = item.kind === 'book' ? position.page : position.seconds;
        if (target !== null && target !== undefined) splitPaneRef.current?.goTo(target);
        setPicking(false);
        return true;
      }
      changeSplit({ kind: item.kind, id: item.id, page: position.page ?? null, seconds: position.seconds ?? null });
      return true;
    },
    [changeSplit, primary, split]
  );

  const handleNavigatorActivate = (item: ContentTreeItem) => {
    if (picking) {
      openBeside(item);
    } else {
      const action = navigatorClickAction(primary, split, item);
      if (action === 'split') openBeside(item);
      if (action === 'navigate') router.push(viewerHref(classSlug, item, { split: liveSplit() }));
    }
    if (!isDesktop) setMobileNavigatorOpen(false);
  };

  const handleSwap = () => {
    if (!split) return;
    const primaryPosition = primaryPaneRef.current?.getPosition() ?? null;
    const current = liveSplit() ?? split;
    router.push(
      viewerHref(classSlug, current, {
        page: current.page,
        seconds: current.seconds,
        split: { ...primary, ...positionFor(primary.kind, primaryPosition) },
      })
    );
  };

  const handleOpenSource = useCallback(
    (target: AskAiSourceTarget) => openBeside({ kind: target.kind, id: target.id }, { page: target.page, seconds: target.seconds }),
    [openBeside]
  );

  const askAiModuleBookIds = useMemo(() => (tree && kind === 'book' ? moduleBookIds(tree, id) : []), [id, kind, tree]);
  const askAiPdfSourceMeta = useMemo(() => (tree ? pdfSourceMeta(tree) : {}), [tree]);

  const kindLabel = kind === 'book' ? 'book' : 'video';

  if (auth.loading || (!source && sourceLoading && !error)) {
    return (
      <div className={`flex min-h-screen items-center justify-center ${PAGE_BACKGROUND}`}>
        <div className="text-center">
          <div className="inline-block h-8 w-8 animate-spin rounded-full border-b-2 border-stone-700" />
          <p className="mt-2 text-stone-600">Loading {kindLabel}...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={`flex min-h-screen items-center justify-center p-4 ${PAGE_BACKGROUND}`}>
        <div className="w-full max-w-md rounded-[28px] border border-stone-200 bg-white/90 p-6 shadow-[0_24px_80px_rgba(28,25,23,0.12)]">
          <div className="mb-4 flex items-center gap-3">
            <svg className="h-12 w-12 flex-shrink-0 text-rose-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div>
              <h3 className="text-lg font-semibold text-stone-900">Error Loading {kind === 'book' ? 'Book' : 'Video'}</h3>
              <p className="mt-1 text-sm text-stone-600">{error}</p>
            </div>
          </div>
          <div className="flex gap-3">
            <button
              onClick={() => void reload()}
              className="flex-1 rounded-2xl bg-stone-900 px-4 py-2.5 text-white transition hover:bg-stone-800"
            >
              Retry
            </button>
            <Link
              href={`/dashboard/class/${slug}?tab=content`}
              className="flex-1 rounded-2xl border border-stone-300 bg-stone-100 px-4 py-2.5 text-center text-stone-700 transition hover:bg-stone-200"
            >
              Back to Class
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!source || !auth.user) return null;

  const primaryPane =
    source.kind === 'book' ? (
      <PdfPane ref={primaryPaneRef} pdfUrl={source.url} title={source.title} initialPage={initialPosition} />
    ) : (
      <VideoPane ref={primaryPaneRef} src={source.url} title={source.title} startAt={initialPosition} />
    );

  const splitPane = split ? (
    <SplitItemPane
      key={`${split.kind}:${split.id}`}
      ref={splitPaneRef}
      target={split}
      userId={userId}
      fallbackTitle={tree ? findTreeItem(tree, split.kind, split.id)?.item.title ?? null : null}
      fullPageHref={viewerHref(classSlug, split, { page: split.page, seconds: split.seconds })}
      onSwap={handleSwap}
      onClose={() => changeSplit(null)}
    />
  ) : null;

  const notesPane = panels.notes ? (
    <NotesPane
      value={note.value}
      onChange={note.setValue}
      ready={note.ready}
      loading={note.loading}
      loadError={note.loadError}
      status={note.status}
      saveError={note.saveError}
      hasUnsavedChanges={note.hasUnsavedChanges}
      updatedAt={note.updatedAt}
      onSaveNow={() => void note.save()}
      onClose={() => setPanels((current) => ({ ...current, notes: false }))}
      autoFocus
    />
  ) : null;

  const classHref = `/dashboard/class/${classSlug}?tab=content`;

  return (
    <div className={`fixed inset-0 flex flex-col overflow-hidden text-stone-900 ${PAGE_BACKGROUND}`}>
      <ViewerHeader
        appLabel={kind === 'book' ? 'Reader' : 'Viewer'}
        className={source.className}
        classHref={classHref}
        title={source.title}
        splitOpen={split !== null}
        splitPickLabel={kind === 'video' ? 'a PDF' : 'a PDF or video'}
        picking={picking}
        onStartPick={() => {
          setPicking(true);
          setNavigatorOpen(true);
        }}
        onSwapSplit={handleSwap}
        onCloseSplit={() => changeSplit(null)}
        notesOpen={panels.notes}
        onToggleNotes={() => setPanels((current) => ({ ...current, notes: !current.notes }))}
        askAiOpen={panels.askAi}
        onToggleAskAi={() => setPanels((current) => ({ ...current, askAi: !current.askAi }))}
      />

      <div ref={layoutRef} className="relative flex min-h-0 flex-1 overflow-hidden">
        {askAiWidth.resizing && <div className="absolute inset-0 z-10 hidden cursor-col-resize md:block" aria-hidden="true" />}

        {panels.askAi && (
          <button
            type="button"
            className="absolute inset-0 z-10 bg-stone-950/20 backdrop-blur-[1px] md:hidden"
            onClick={() => setPanels((current) => ({ ...current, askAi: false }))}
            aria-label="Close Ask AI panel"
          />
        )}

        <NavigatorDrawer open={navigatorOpen} onOpenChange={setNavigatorOpen}>
          {classId && (
            <ContentNavigator
              classId={classId}
              tree={tree}
              loading={content.loading}
              error={content.error}
              onRetry={() => void content.reload()}
              primary={primary}
              split={split}
              onActivate={handleNavigatorActivate}
              onOpenBeside={(item) => {
                openBeside(item);
                if (!isDesktop) setMobileNavigatorOpen(false);
              }}
              fullPageHref={(item) => viewerHref(classSlug, item)}
              picking={picking}
              pickLabel={kind === 'video' ? 'a PDF' : 'a PDF or video'}
              onCancelPick={() => setPicking(false)}
            />
          )}
        </NavigatorDrawer>

        <main className="min-h-0 min-w-0 flex-1 overflow-hidden py-3 pl-10 pr-3 sm:py-4 sm:pr-4">
          <SplitLayout
            orientation={isDesktop ? 'horizontal' : 'vertical'}
            primary={primaryPane}
            item={splitPane}
            notes={notesPane}
          />
        </main>

        <BookAskAIPanel
          bookId={id}
          classId={source.classId}
          classSlug={slug}
          bookTitle={source.title}
          moduleBookIds={askAiModuleBookIds}
          pdfSourceMeta={askAiPdfSourceMeta}
          hasModuleScope={askAiModuleBookIds.length > 0}
          sourceKind={kind === 'book' ? 'pdf' : 'video'}
          askAiPath={kind === 'video' ? `/api/recordings/${id}/ask-ai` : undefined}
          open={panels.askAi}
          desktopWidth={askAiWidth.width}
          resizing={askAiWidth.resizing}
          onClose={() => setPanels((current) => ({ ...current, askAi: false }))}
          onJumpToPage={kind === 'book' ? (page) => primaryPaneRef.current?.goTo(page) : undefined}
          onJumpToTimestamp={kind === 'video' ? (seconds) => primaryPaneRef.current?.goTo(seconds) : undefined}
          onOpenSource={handleOpenSource}
          onResizeStart={askAiWidth.onResizeStart}
        />
      </div>
    </div>
  );
}
