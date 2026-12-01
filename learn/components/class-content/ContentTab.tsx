'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { supabase } from '@/lib/supabase';
import { formatDate, getErrorMessage } from '@/lib/utils';
import { formatDuration, formatFileSize, getFileNameFromStoragePath } from '@/lib/class-content/format';
import { loadRecordingsWithPlacement } from '@/lib/class-content/load';
import {
  applyPlacements,
  contentKey,
  matchesFilter,
  nextPosition,
  normalizeSections,
  planContentMove,
  sectionEntries,
  type ContentEntry,
  type ContentFilter,
  type ContentKind,
  type ContentRef,
  type DropPlacement,
  type PlacementUpdate,
} from '@/lib/class-content/order';
import { PdfUploadModal } from '@/components/PdfUploadModal';
import { VideoUploadModal } from '@/components/VideoUploadModal';
import { ProcessingStatusBadge } from '@/components/ProcessingStatusBadge';
import { ContentItemCard, PdfIcon, VideoIcon, VideoStatusBadge, type ProcessingStatus } from '@/components/class-content/ContentItemCard';

interface BookSection {
  id: string;
  class_id: string;
  title: string;
  position: number;
  created_at: string;
  updated_at: string;
}

interface Book {
  id: string;
  class_id: string;
  section_id: string | null;
  title: string;
  pdf_url: string;
  file_size: number | null;
  processing_status: ProcessingStatus;
  storage_path: string | null;
  position: number;
  uploaded_at: string;
}

interface Recording {
  id: string;
  class_id: string;
  section_id: string | null;
  title: string;
  video_url: string;
  storage_path: string | null;
  duration: number | null;
  processing_status: ProcessingStatus;
  position: number;
  uploaded_at: string;
}

const RECORDING_COLUMNS = 'id, class_id, title, video_url, storage_path, duration, processing_status, uploaded_at';

interface DraggedItem extends ContentRef {
  fromSectionId: string | null;
}

interface ItemDropTarget {
  sectionId: string | null;
  targetKey: string | null;
  placement: DropPlacement;
}

interface SectionDropTarget {
  sectionId: string;
  placement: 'before' | 'after';
}

interface UploadTarget {
  kind: ContentKind;
  sectionId: string | null;
  startingPosition: number;
}

interface ItemMenu extends ContentRef {
  top: number;
  left: number;
}

const FILTER_OPTIONS: Array<{ value: ContentFilter; label: string }> = [
  { value: 'all', label: 'Both' },
  { value: 'resources', label: 'Resources' },
  { value: 'videos', label: 'Videos' },
];

const MENU_WIDTH = 224;

function compareSections(a: BookSection, b: BookSection) {
  return a.position - b.position || a.title.localeCompare(b.title);
}

function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function summarize(entries: ContentEntry[]) {
  const pdfs = entries.filter((entry) => entry.kind === 'book').length;
  const videos = entries.length - pdfs;
  const parts = [];
  if (pdfs > 0) parts.push(plural(pdfs, 'PDF'));
  if (videos > 0) parts.push(plural(videos, 'video'));
  return parts.length > 0 ? parts.join(' · ') : 'Empty';
}

function dropPlacement(event: ReactDragEvent<HTMLElement>): 'before' | 'after' {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
}

interface ContentTabProps {
  classId: string;
  slug: string;
  canEditClass: boolean;
}

/**
 * The class page's Content tab: PDFs and videos together, grouped by section, with a filter for
 * resources (PDFs), videos, or both. Editors can reorder items and move them between sections by
 * dragging, or with "Move to" in an item's menu.
 */
export function ContentTab({ classId, slug, canEditClass }: ContentTabProps) {
  const [books, setBooks] = useState<Book[]>([]);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [sections, setSections] = useState<BookSection[]>([]);
  /** False until supabase/09_RECORDINGS_IN_SECTIONS.sql is applied; videos can't be moved then. */
  const [placementReady, setPlacementReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ContentFilter>('all');

  const [newSectionTitle, setNewSectionTitle] = useState('');
  const [creatingSection, setCreatingSection] = useState(false);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [sectionTitleDraft, setSectionTitleDraft] = useState('');
  const [draggedSectionId, setDraggedSectionId] = useState<string | null>(null);
  const [sectionDropTarget, setSectionDropTarget] = useState<SectionDropTarget | null>(null);

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [busy, setBusy] = useState<{ key: string; action: 'process' | 'delete' } | null>(null);
  const [draggedItem, setDraggedItem] = useState<DraggedItem | null>(null);
  const draggedItemRef = useRef<DraggedItem | null>(null);
  const [itemDropTarget, setItemDropTarget] = useState<ItemDropTarget | null>(null);
  const [itemMenu, setItemMenu] = useState<ItemMenu | null>(null);
  const itemMenuRef = useRef<HTMLDivElement | null>(null);
  const [uploadTarget, setUploadTarget] = useState<UploadTarget | null>(null);

  const loadBooks = useCallback(async () => {
    const { data, error } = await supabase.from('books').select('*').eq('class_id', classId);
    if (error) throw error;
    setBooks((data || []) as Book[]);
  }, [classId]);

  const loadSections = useCallback(async () => {
    const { data, error } = await supabase
      .from('book_sections')
      .select('*')
      .eq('class_id', classId)
      .order('position', { ascending: true });
    if (error) throw error;
    setSections((data || []) as BookSection[]);
  }, [classId]);

  const loadRecordings = useCallback(async () => {
    const result = await loadRecordingsWithPlacement<Omit<Recording, 'section_id' | 'position'>>(supabase, classId, RECORDING_COLUMNS);
    setRecordings(result.rows);
    setPlacementReady(result.placementReady);
  }, [classId]);

  const loadAll = useCallback(async () => {
    await Promise.all([loadBooks(), loadSections(), loadRecordings()]);
  }, [loadBooks, loadSections, loadRecordings]);

  const reload = useCallback(() => {
    loadAll().catch((error) => console.error('Error reloading class content:', error));
  }, [loadAll]);

  useEffect(() => {
    let cancelled = false;
    loadAll()
      .then(() => {
        if (!cancelled) setLoadError(null);
      })
      .catch((error) => {
        console.error('Error loading class content:', error);
        if (!cancelled) setLoadError(getErrorMessage(error, 'Failed to load class content'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadAll]);

  useEffect(() => {
    if (!itemMenu) return;
    const menuKey = contentKey(itemMenu);

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (itemMenuRef.current?.contains(target)) return;
      if (target.closest(`[data-content-menu-trigger="${menuKey}"]`)) return;
      setItemMenu(null);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setItemMenu(null);
    };
    const closeMenu = (event?: Event) => {
      // Scrolling inside the menu itself (long "Move to" lists) must not close it.
      if (event?.type === 'scroll' && event.target instanceof Node && itemMenuRef.current?.contains(event.target)) return;
      setItemMenu(null);
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [itemMenu]);

  const orderedSections = useMemo(() => [...sections].sort(compareSections), [sections]);
  const entries = useMemo(
    () =>
      normalizeSections<ContentEntry>(
        [
          ...books.map((book) => ({ kind: 'book' as const, id: book.id, sectionId: book.section_id, position: book.position, uploadedAt: book.uploaded_at })),
          ...recordings.map((recording) => ({
            kind: 'video' as const,
            id: recording.id,
            sectionId: recording.section_id,
            position: recording.position,
            uploadedAt: recording.uploaded_at,
          })),
        ],
        sections.map((section) => section.id)
      ),
    [books, recordings, sections]
  );
  const bookById = useMemo(() => new Map(books.map((book) => [book.id, book])), [books]);
  const recordingById = useMemo(() => new Map(recordings.map((recording) => [recording.id, recording])), [recordings]);

  const canDrag = (entry: ContentRef) => canEditClass && (entry.kind === 'book' || placementReady);

  // ---- Moving items -------------------------------------------------------------------------

  const persistPlacements = async (updates: PlacementUpdate[]) => {
    const results = await Promise.all(
      updates.map((update) =>
        supabase
          .from(update.kind === 'book' ? 'books' : 'recordings')
          .update({ section_id: update.sectionId, position: update.position })
          .eq('id', update.id)
          .eq('class_id', classId)
          .select('id')
      )
    );
    const failed = results.find((result) => result.error);
    if (failed?.error) throw failed.error;
    if (results.some((result) => !result.data || result.data.length === 0)) {
      throw new Error('Some items could not be moved. They may have been deleted, or you may no longer be able to edit this class.');
    }
  };

  const moveItem = async (item: ContentRef, targetSectionId: string | null, targetKey: string | null, placement: DropPlacement) => {
    // Before migration 09, videos have no position column: plan moves over PDFs only.
    const movable = placementReady ? entries : entries.filter((entry) => entry.kind === 'book');
    const updates = planContentMove(movable, { dragged: item, targetSectionId, targetKey, placement });
    if (updates.length === 0) return;

    setBooks((current) => applyPlacements(current, updates, 'book'));
    setRecordings((current) => applyPlacements(current, updates, 'video'));
    try {
      await persistPlacements(updates);
    } catch (error) {
      console.error('Error moving content:', error);
      alert(getErrorMessage(error, 'Failed to move item'));
      reload();
    }
  };

  const clearItemDrag = () => {
    draggedItemRef.current = null;
    setDraggedItem(null);
    setItemDropTarget(null);
  };

  const updateItemDropTarget = (next: ItemDropTarget) => {
    setItemDropTarget((current) =>
      current && current.sectionId === next.sectionId && current.targetKey === next.targetKey && current.placement === next.placement
        ? current
        : next
    );
  };

  const handleItemDragStart = (event: ReactDragEvent<HTMLElement>, entry: ContentEntry) => {
    if (!canDrag(entry)) return;
    // Sections are draggable too; don't let an item drag also start a section drag.
    event.stopPropagation();
    const next = { kind: entry.kind, id: entry.id, fromSectionId: entry.sectionId };
    draggedItemRef.current = next;
    setDraggedItem(next);
    setItemMenu(null);
    setItemDropTarget(null);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', contentKey(entry));
  };

  /** Lets an item be dropped anywhere on a section card (e.g. its header): it goes to the end. */
  const sectionItemDropHandlers = (sectionId: string | null) => ({
    onDragOver: (event: ReactDragEvent<HTMLElement>) => {
      if (!canEditClass || !draggedItemRef.current) return false;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      updateItemDropTarget({ sectionId, targetKey: null, placement: 'inside' });
      return true;
    },
    onDrop: (event: ReactDragEvent<HTMLElement>) => {
      if (!canEditClass || !draggedItemRef.current) return false;
      event.preventDefault();
      void handleDropItem(sectionId, null, 'inside');
      return true;
    },
  });

  const handleDropItem = async (targetSectionId: string | null, targetKey: string | null, placement: DropPlacement) => {
    const active = draggedItemRef.current ?? draggedItem;
    clearItemDrag();
    if (!active) return;
    await moveItem(active, targetSectionId, targetKey, placement);
  };

  // ---- Sections -----------------------------------------------------------------------------

  const handleCreateSection = async () => {
    if (!canEditClass || !newSectionTitle.trim()) return;
    try {
      setCreatingSection(true);
      const position = sections.reduce((next, section) => Math.max(next, section.position + 1), 0);
      const { error } = await supabase.from('book_sections').insert({ class_id: classId, title: newSectionTitle.trim(), position });
      if (error) throw error;
      setNewSectionTitle('');
      await loadSections();
    } catch (error) {
      console.error('Error creating section:', error);
      alert(getErrorMessage(error, 'Failed to create section'));
    } finally {
      setCreatingSection(false);
    }
  };

  const persistSectionOrder = async (ordered: BookSection[]) => {
    setSections(ordered.map((section, index) => ({ ...section, position: index })));
    await Promise.all(
      ordered.map(async (section, index) => {
        if (section.position === index) return;
        const { error } = await supabase.from('book_sections').update({ position: index }).eq('id', section.id);
        if (error) throw error;
      })
    );
    await loadSections();
  };

  const handleDropSection = async (targetSectionId: string, placement: 'before' | 'after') => {
    if (!draggedSectionId || draggedSectionId === targetSectionId) return;
    const sourceIndex = orderedSections.findIndex((section) => section.id === draggedSectionId);
    const targetIndexBase = orderedSections.findIndex((section) => section.id === targetSectionId);
    if (sourceIndex < 0 || targetIndexBase < 0) {
      setDraggedSectionId(null);
      setSectionDropTarget(null);
      return;
    }

    const next = [...orderedSections];
    const [dragged] = next.splice(sourceIndex, 1);
    let insertIndex = targetIndexBase;
    if (sourceIndex < targetIndexBase) insertIndex -= 1;
    if (placement === 'after') insertIndex += 1;
    next.splice(Math.max(0, insertIndex), 0, dragged);

    try {
      await persistSectionOrder(next);
    } catch (error) {
      console.error('Error reordering section:', error);
      reload();
      alert(getErrorMessage(error, 'Failed to reorder section'));
    } finally {
      setDraggedSectionId(null);
      setSectionDropTarget(null);
    }
  };

  const handleRenameSection = async () => {
    const title = sectionTitleDraft.trim();
    if (!editingSectionId || !title) return;
    const sectionId = editingSectionId;
    try {
      const { error } = await supabase.from('book_sections').update({ title }).eq('id', sectionId);
      if (error) throw error;
      setEditingSectionId(null);
      setSectionTitleDraft('');
      setSections((current) => current.map((section) => (section.id === sectionId ? { ...section, title } : section)));
    } catch (error) {
      console.error('Error renaming section:', error);
      alert(getErrorMessage(error, 'Failed to rename section'));
    }
  };

  const handleSectionDragStart = (event: ReactDragEvent<HTMLElement>, sectionId: string) => {
    if (!canEditClass) return;
    setDraggedSectionId(sectionId);
    setSectionDropTarget({ sectionId, placement: 'before' });
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', sectionId);
  };

  // ---- Item actions -------------------------------------------------------------------------

  const cancelEdit = () => {
    setEditingKey(null);
    setTitleDraft('');
  };

  const commitEdit = async (entry: ContentRef) => {
    const title = titleDraft.trim();
    if (!title) {
      cancelEdit();
      return;
    }
    try {
      const { error } = await supabase
        .from(entry.kind === 'book' ? 'books' : 'recordings')
        .update({ title })
        .eq('id', entry.id);
      if (error) throw error;
      if (entry.kind === 'book') {
        setBooks((current) => current.map((book) => (book.id === entry.id ? { ...book, title } : book)));
      } else {
        setRecordings((current) => current.map((recording) => (recording.id === entry.id ? { ...recording, title } : recording)));
      }
      cancelEdit();
    } catch (error) {
      console.error('Error renaming item:', error);
      alert(getErrorMessage(error, entry.kind === 'book' ? 'Failed to rename PDF' : 'Failed to rename video'));
    }
  };

  const handleProcessBook = async (book: Book) => {
    if (!canEditClass) return;
    setItemMenu(null);
    if (!book.storage_path) {
      alert('This PDF does not have a storage path to process.');
      return;
    }
    const key = contentKey({ kind: 'book', id: book.id });
    try {
      setBusy({ key, action: 'process' });
      const { error: updateError } = await supabase
        .from('books')
        .update({ processing_status: 'pending', error_message: null })
        .eq('id', book.id);
      if (updateError) throw updateError;
      setBooks((current) => current.map((item) => (item.id === book.id ? { ...item, processing_status: 'pending' } : item)));

      const response = await fetch('/api/process-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          book_id: book.id,
          class_id: book.class_id,
          title: book.title,
          storage_path: book.storage_path,
          file_name: getFileNameFromStoragePath(book.storage_path, book.title),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error : 'Failed to start PDF processing');
    } catch (error) {
      console.error('Error processing PDF:', error);
      alert(getErrorMessage(error, 'Failed to start PDF processing'));
      reload();
    } finally {
      setBusy(null);
    }
  };

  const handleProcessRecording = async (recording: Recording) => {
    if (!canEditClass) return;
    setItemMenu(null);
    if (!recording.storage_path) {
      alert('This video does not have a storage path to process.');
      return;
    }
    const key = contentKey({ kind: 'video', id: recording.id });
    try {
      setBusy({ key, action: 'process' });
      const { error: updateError } = await supabase.from('recordings').update({ processing_status: 'pending' }).eq('id', recording.id);
      if (updateError) throw updateError;
      setRecordings((current) => current.map((item) => (item.id === recording.id ? { ...item, processing_status: 'pending' } : item)));

      const response = await fetch('/api/process-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recording_id: recording.id,
          class_id: recording.class_id,
          title: recording.title,
          storage_path: recording.storage_path,
          file_name: getFileNameFromStoragePath(recording.storage_path, recording.title, '.mp4'),
          duration: recording.duration,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error : 'Failed to start video processing');
      await loadRecordings();
    } catch (error) {
      console.error('Error processing video:', error);
      alert(getErrorMessage(error, 'Failed to start video processing'));
      reload();
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async (entry: ContentRef, title: string) => {
    if (!canEditClass) return;
    setItemMenu(null);
    const noun = entry.kind === 'book' ? 'PDF' : 'video';
    if (!window.confirm(`Delete "${title}"? This will remove the ${noun} file too.`)) return;

    try {
      setBusy({ key: contentKey(entry), action: 'delete' });
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData?.session?.access_token) throw new Error('Your session has expired. Please sign in again.');

      const response = await fetch(entry.kind === 'book' ? `/api/books/${entry.id}` : `/api/recordings/${entry.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error : `Failed to delete ${noun}`);

      // Gaps left in positions are harmless: ordering is relative and uploads append at max + 1.
      await (entry.kind === 'book' ? loadBooks() : loadRecordings());
    } catch (error) {
      console.error(`Error deleting ${noun}:`, error);
      alert(getErrorMessage(error, `Failed to delete ${noun}`));
    } finally {
      setBusy(null);
    }
  };

  const openItemMenu = (event: ReactMouseEvent<HTMLButtonElement>, entry: ContentEntry) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const moveRows = orderedSections.length + 1;
    const estimatedHeight = Math.min(window.innerHeight * 0.6, 120 + moveRows * 36);
    const left = Math.min(window.innerWidth - MENU_WIDTH - 16, Math.max(16, rect.right - MENU_WIDTH));
    const top = Math.max(16, Math.min(window.innerHeight - 16 - estimatedHeight, rect.bottom + 8));
    setItemMenu((current) =>
      current && contentKey(current) === contentKey(entry) ? null : { kind: entry.kind, id: entry.id, top, left }
    );
  };

  const openUpload = (kind: ContentKind, sectionId: string | null) => {
    // Before migration 09, videos carry a placeholder position; don't let it push PDFs back.
    const placed = placementReady ? entries : entries.filter((entry) => entry.kind === 'book');
    setUploadTarget({ kind, sectionId, startingPosition: nextPosition(placed, sectionId) });
  };

  const handleUploadSuccess = () => {
    setUploadTarget(null);
    reload();
  };

  // ---- Rendering ----------------------------------------------------------------------------

  const counts = {
    all: entries.length,
    resources: books.length,
    videos: recordings.length,
  };

  const renderDropIndicator = (compact = false) => (
    <div className={`rounded-full bg-sky-500/90 shadow-sm transition-all ${compact ? 'my-1 h-1.5' : 'my-2 h-2'}`} aria-hidden="true" />
  );

  const renderCard = (entry: ContentEntry) => {
    const key = contentKey(entry);
    const book = entry.kind === 'book' ? bookById.get(entry.id) : undefined;
    const recording = entry.kind === 'video' ? recordingById.get(entry.id) : undefined;
    const item = book ?? recording;
    if (!item) return null;

    const meta = book ? (
      <>
        <ProcessingStatusBadge
          bookId={book.id}
          initialStatus={book.processing_status}
          onStatusChange={(status) =>
            setBooks((current) => current.map((candidate) => (candidate.id === book.id ? { ...candidate, processing_status: status } : candidate)))
          }
        />
        <span>{formatFileSize(book.file_size)}</span>
        <span>Uploaded {formatDate(book.uploaded_at)}</span>
      </>
    ) : (
      <>
        <VideoStatusBadge status={recording!.processing_status} />
        <span>{formatDuration(recording!.duration)}</span>
        <span>Uploaded {formatDate(recording!.uploaded_at)}</span>
      </>
    );

    return (
      <ContentItemCard
        kind={entry.kind}
        itemKey={key}
        title={item.title}
        href={book ? `/dashboard/class/${slug}/book/${book.id}` : `/dashboard/class/${slug}/video/${recording!.id}`}
        meta={meta}
        canEdit={canEditClass}
        canDrag={canDrag(entry)}
        editing={editingKey === key}
        titleDraft={titleDraft}
        onTitleDraftChange={setTitleDraft}
        onStartEdit={() => {
          setEditingKey(key);
          setTitleDraft(item.title);
        }}
        onCommitEdit={() => void commitEdit(entry)}
        onCancelEdit={cancelEdit}
        onHandleDragStart={(event) => handleItemDragStart(event, entry)}
        menuDisabled={busy?.key === key}
        onOpenMenu={(event) => openItemMenu(event, entry)}
      />
    );
  };

  const renderItems = (sectionId: string | null) => {
    const all = sectionEntries(entries, sectionId);
    const visible = all.filter((entry) => matchesFilter(entry.kind, filter));
    const isInsideTarget = itemDropTarget?.sectionId === sectionId && itemDropTarget.targetKey === null;
    const insideTarget: ItemDropTarget = { sectionId, targetKey: null, placement: 'inside' };

    const containerHandlers = {
      onDragEnter: (event: ReactDragEvent<HTMLDivElement>) => {
        if (!canEditClass || !draggedItemRef.current) return;
        event.preventDefault();
        updateItemDropTarget(insideTarget);
      },
      onDragOver: (event: ReactDragEvent<HTMLDivElement>) => {
        if (!canEditClass || !draggedItemRef.current) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (visible.length === 0 || event.target === event.currentTarget) updateItemDropTarget(insideTarget);
      },
      onDrop: (event: ReactDragEvent<HTMLDivElement>) => {
        // Section drags fall through to the section's own drop handler.
        if (!canEditClass || !draggedItemRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        void handleDropItem(sectionId, null, 'inside');
      },
    };

    if (visible.length === 0) {
      const hidden = all.length;
      return (
        <div
          {...containerHandlers}
          className={`flex items-center justify-center rounded-[24px] border-2 border-dashed px-4 text-sm transition ${hidden === 0 ? 'min-h-32 py-8' : 'min-h-20 py-5'} ${isInsideTarget ? 'border-sky-400 bg-sky-50/80 text-sky-700 shadow-[0_12px_28px_rgba(14,165,233,0.12)]' : 'border-stone-300 bg-stone-50/80 text-stone-500'}`}
        >
          <div className="text-center">
            {hidden === 0 ? (
              <>
                <p className="font-medium">{canEditClass ? 'Drop PDFs or videos here' : 'Nothing here yet'}</p>
                <p className="mt-1 text-xs opacity-80">
                  {canEditClass ? 'This section is empty. Drag content into it, or use the Add buttons above.' : 'Content added to this section will show up here.'}
                </p>
              </>
            ) : (
              <>
                <p className="font-medium">{filter === 'videos' ? 'No videos in this section' : 'No resources in this section'}</p>
                <p className="mt-1 text-xs opacity-80">{plural(hidden, 'item')} hidden by the filter.</p>
              </>
            )}
          </div>
        </div>
      );
    }

    return (
      <div {...containerHandlers} className={`space-y-3 rounded-[24px] transition ${isInsideTarget ? 'bg-sky-50/70 p-2.5' : ''}`}>
        {visible.map((entry) => {
          const key = contentKey(entry);
          const isTarget = itemDropTarget?.sectionId === sectionId && itemDropTarget.targetKey === key;
          const isDragging = draggedItem !== null && contentKey(draggedItem) === key;
          return (
            <div key={key}>
              {isTarget && itemDropTarget?.placement === 'before' && renderDropIndicator()}
              <div
                draggable={canDrag(entry)}
                onDragStart={(event) => handleItemDragStart(event, entry)}
                onDragEnd={clearItemDrag}
                onDragOver={(event) => {
                  const active = draggedItemRef.current;
                  if (!canEditClass || !active) return;
                  // Stop here even over the dragged card itself, so the container doesn't treat it
                  // as "drop at the end of the section".
                  event.stopPropagation();
                  if (contentKey(active) === key) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  updateItemDropTarget({ sectionId, targetKey: key, placement: dropPlacement(event) });
                }}
                onDrop={(event) => {
                  const active = draggedItemRef.current;
                  if (!canEditClass || !active) return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (contentKey(active) === key) {
                    clearItemDrag();
                    return;
                  }
                  void handleDropItem(sectionId, key, dropPlacement(event));
                }}
                className={`rounded-[24px] border bg-white/95 p-4 shadow-[0_14px_35px_rgba(15,23,42,0.08)] transition-all ${isDragging ? 'scale-[0.99] opacity-60' : 'opacity-100'} ${isTarget ? 'border-sky-300 shadow-[0_18px_45px_rgba(14,165,233,0.14)]' : 'border-stone-200'} ${canDrag(entry) ? 'cursor-grab active:cursor-grabbing' : ''}`}
              >
                {renderCard(entry)}
              </div>
              {isTarget && itemDropTarget?.placement === 'after' && renderDropIndicator()}
            </div>
          );
        })}
        {isInsideTarget && renderDropIndicator(true)}
      </div>
    );
  };

  const renderAddButtons = (sectionId: string | null) => (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => openUpload('book', sectionId)}
        className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 hover:bg-stone-100"
      >
        <PdfIcon />
        Add PDFs
      </button>
      {(placementReady || sectionId === null) && (
        <button
          type="button"
          onClick={() => openUpload('video', sectionId)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 hover:bg-stone-100"
        >
          <VideoIcon />
          Add videos
        </button>
      )}
    </div>
  );

  const unassigned = sectionEntries(entries, null);
  const showUnassigned = unassigned.length > 0 || (draggedItem !== null && draggedItem.fromSectionId !== null);
  const menuEntry = itemMenu ? entries.find((entry) => contentKey(entry) === contentKey(itemMenu)) ?? null : null;
  const menuBook = menuEntry?.kind === 'book' ? bookById.get(menuEntry.id) ?? null : null;
  const menuRecording = menuEntry?.kind === 'video' ? recordingById.get(menuEntry.id) ?? null : null;
  const menuKey = menuEntry ? contentKey(menuEntry) : null;
  const moveTargets = menuEntry && canDrag(menuEntry)
    ? [
        ...orderedSections.filter((section) => section.id !== menuEntry.sectionId).map((section) => ({ id: section.id as string | null, title: section.title })),
        ...(menuEntry.sectionId !== null ? [{ id: null as string | null, title: 'Unassigned' }] : []),
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">Content</h3>
          <p className="text-sm text-stone-500">
            {canEditClass
              ? 'PDFs and videos, grouped by section. Drag items to reorder them or move them between sections, or use Move to in an item’s menu. Click a title to rename it.'
              : 'PDFs and videos for this class, grouped by section.'}
          </p>
        </div>
        {canEditClass && (
          <div className="flex shrink-0 flex-wrap gap-2">
            <button
              type="button"
              onClick={() => openUpload('book', null)}
              className="flex items-center gap-2 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
            >
              <PdfIcon />
              Upload PDFs
            </button>
            <button
              type="button"
              onClick={() => openUpload('video', null)}
              className="flex items-center gap-2 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
            >
              <VideoIcon />
              Upload videos
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="group" aria-label="Filter content" className="inline-flex w-fit rounded-full border border-stone-200 bg-stone-100/80 p-1">
          {FILTER_OPTIONS.map((option) => {
            const active = filter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(option.value)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${active ? 'bg-white text-slate-950 shadow-sm' : 'text-stone-600 hover:text-slate-900'}`}
              >
                {option.value === 'resources' && <PdfIcon className="h-3.5 w-3.5" />}
                {option.value === 'videos' && <VideoIcon className="h-3.5 w-3.5" />}
                {option.label}
                <span className={`rounded-full px-1.5 text-xs ${active ? 'bg-stone-100 text-stone-600' : 'text-stone-400'}`}>{counts[option.value]}</span>
              </button>
            );
          })}
        </div>
        {filter !== 'all' && (
          <p className="text-xs text-stone-500">
            Showing {filter === 'videos' ? 'videos' : 'resources (PDFs)'} only.{' '}
            <button type="button" onClick={() => setFilter('all')} className="font-medium text-sky-700 hover:underline">
              Show both
            </button>
          </p>
        )}
      </div>

      {canEditClass && !placementReady && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Videos stay in Unassigned until <code className="rounded bg-amber-100 px-1">supabase/09_RECORDINGS_IN_SECTIONS.sql</code> is run in
          the Supabase SQL Editor. After that you can move them into sections.
        </div>
      )}

      {canEditClass && (
        <div className="rounded-2xl border border-stone-200 bg-stone-50/80 p-4">
          <div className="flex flex-col gap-4 md:flex-row md:items-end">
            <div className="flex-1">
              <label htmlFor="section-title" className="mb-1 block text-sm font-medium text-stone-700">
                Create section
              </label>
              <input
                id="section-title"
                type="text"
                value={newSectionTitle}
                onChange={(event) => setNewSectionTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void handleCreateSection();
                  }
                }}
                placeholder="e.g., Week 1"
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleCreateSection()}
              disabled={creatingSection || !newSectionTitle.trim()}
              className="rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {creatingSection ? 'Creating...' : 'Add Section'}
            </button>
          </div>
        </div>
      )}

      {loadError && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => {
              setLoadError(null);
              loadAll().catch((error) => setLoadError(getErrorMessage(error, 'Failed to load class content')));
            }}
            className="rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-100"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50/80 py-12 text-center">
          <p className="text-stone-500">Loading content...</p>
        </div>
      ) : orderedSections.length === 0 && entries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50/80 py-12 text-center">
          <p className="text-stone-500">{canEditClass ? 'No content yet. Upload PDFs or videos to get started.' : 'No content yet.'}</p>
        </div>
      ) : (
        <div className="space-y-6">
          {orderedSections.map((section) => {
            const all = sectionEntries(entries, section.id);
            return (
              <div key={section.id}>
                {sectionDropTarget?.sectionId === section.id && sectionDropTarget.placement === 'before' && (
                  <div className="my-3 h-2 rounded-full bg-sky-500/90 shadow-sm" aria-hidden="true" />
                )}
                <section
                  draggable={canEditClass}
                  onDragStart={(event) => handleSectionDragStart(event, section.id)}
                  onDragEnd={() => {
                    setDraggedSectionId(null);
                    setSectionDropTarget(null);
                  }}
                  onDragOver={(event) => {
                    if (sectionItemDropHandlers(section.id).onDragOver(event)) return;
                    if (!canEditClass || !draggedSectionId || draggedSectionId === section.id) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    const placement = dropPlacement(event);
                    setSectionDropTarget((current) =>
                      current?.sectionId === section.id && current.placement === placement ? current : { sectionId: section.id, placement }
                    );
                  }}
                  onDrop={(event) => {
                    if (sectionItemDropHandlers(section.id).onDrop(event)) return;
                    if (!canEditClass || !draggedSectionId || draggedSectionId === section.id) return;
                    event.preventDefault();
                    void handleDropSection(section.id, dropPlacement(event));
                  }}
                  className={`overflow-hidden rounded-[24px] border bg-white/90 shadow-[0_14px_35px_rgba(15,23,42,0.05)] transition-all ${draggedSectionId === section.id ? 'opacity-60' : 'opacity-100'} ${sectionDropTarget?.sectionId === section.id ? 'border-sky-300 shadow-md' : 'border-stone-200'} ${canEditClass ? 'cursor-grab active:cursor-grabbing' : ''}`}
                >
                  <div className="border-b border-stone-200 bg-stone-50/80 px-5 py-4">
                    <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                      <div className="min-w-0">
                        <div className="flex items-center gap-3">
                          {canEditClass && (
                            <div
                              draggable
                              onDragStart={(event) => {
                                event.stopPropagation();
                                handleSectionDragStart(event, section.id);
                              }}
                              className="inline-flex select-none items-center gap-2 rounded-full border border-stone-200 bg-white/90 px-2.5 py-1 text-xs font-medium text-stone-500 shadow-sm"
                            >
                              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h.01M8 12h.01M8 17h.01M16 7h.01M16 12h.01M16 17h.01" />
                              </svg>
                              Drag
                            </div>
                          )}
                          {editingSectionId === section.id ? (
                            <input
                              value={sectionTitleDraft}
                              onChange={(event) => setSectionTitleDraft(event.target.value)}
                              onClick={(event) => event.stopPropagation()}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  void handleRenameSection();
                                }
                                if (event.key === 'Escape') {
                                  setEditingSectionId(null);
                                  setSectionTitleDraft('');
                                }
                              }}
                              onBlur={() => {
                                if (!sectionTitleDraft.trim()) {
                                  setEditingSectionId(null);
                                  setSectionTitleDraft('');
                                  return;
                                }
                                void handleRenameSection();
                              }}
                              autoFocus
                              aria-label="Section title"
                              className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                if (!canEditClass) return;
                                setEditingSectionId(section.id);
                                setSectionTitleDraft(section.title);
                              }}
                              className="inline-flex min-w-0 items-center gap-2 truncate text-left text-lg font-semibold text-slate-950"
                            >
                              <span className="truncate">{section.title}</span>
                              {canEditClass && (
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
                        <p className="mt-1 text-sm text-stone-500">{summarize(all)}</p>
                      </div>
                      {canEditClass && renderAddButtons(section.id)}
                    </div>
                  </div>
                  <div className="px-5 py-5">{renderItems(section.id)}</div>
                </section>
                {sectionDropTarget?.sectionId === section.id && sectionDropTarget.placement === 'after' && (
                  <div className="my-3 h-2 rounded-full bg-sky-500/90 shadow-sm" aria-hidden="true" />
                )}
              </div>
            );
          })}

          {showUnassigned && (
            <section
              onDragOver={(event) => void sectionItemDropHandlers(null).onDragOver(event)}
              onDrop={(event) => void sectionItemDropHandlers(null).onDrop(event)}
              className="overflow-hidden rounded-[24px] border border-stone-200 bg-white/90 shadow-[0_14px_35px_rgba(15,23,42,0.05)]">
              <div className="border-b border-stone-200 bg-stone-50/80 px-5 py-4">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <div className="flex items-center gap-3">
                      <span className="inline-flex rounded-full bg-stone-700 px-2.5 py-1 text-xs font-semibold text-white">Unassigned</span>
                      <h4 className="text-lg font-semibold text-slate-950">Not in a section</h4>
                    </div>
                    <p className="mt-2 text-sm text-stone-600">{summarize(unassigned)}</p>
                  </div>
                </div>
              </div>
              <div className="px-5 py-5">{renderItems(null)}</div>
            </section>
          )}
        </div>
      )}

      {itemMenu && menuEntry && menuKey && (menuBook || menuRecording) && (
        <div
          ref={itemMenuRef}
          role="menu"
          className="fixed z-50 max-h-[60vh] overflow-y-auto rounded-2xl border border-stone-200 bg-white/95 py-1 shadow-[0_22px_60px_rgba(15,23,42,0.16)] backdrop-blur"
          style={{ top: itemMenu.top, left: itemMenu.left, width: MENU_WIDTH }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => void (menuBook ? handleProcessBook(menuBook) : handleProcessRecording(menuRecording!))}
            className="block w-full px-4 py-2.5 text-left text-sm font-medium text-stone-700 hover:bg-stone-50"
          >
            {busy?.key === menuKey && busy.action === 'process' ? 'Processing...' : menuBook ? 'Process PDF' : 'Process Video'}
          </button>
          {moveTargets.length > 0 && (
            <>
              <div className="my-1 border-t border-stone-100" />
              <p className="px-4 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-stone-400">Move to</p>
              {moveTargets.map((target) => (
                <button
                  key={target.id ?? 'unassigned'}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setItemMenu(null);
                    void moveItem(menuEntry, target.id, null, 'inside');
                  }}
                  className="block w-full truncate px-4 py-2 text-left text-sm text-stone-700 hover:bg-stone-50"
                >
                  {target.title}
                </button>
              ))}
            </>
          )}
          <div className="my-1 border-t border-stone-100" />
          <button
            type="button"
            role="menuitem"
            onClick={() => void handleDelete(menuEntry, (menuBook ?? menuRecording)!.title)}
            className="block w-full px-4 py-2.5 text-left text-sm font-medium text-red-600 hover:bg-red-50"
          >
            {busy?.key === menuKey && busy.action === 'delete' ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      )}

      {uploadTarget?.kind === 'book' && (
        <PdfUploadModal
          classId={classId}
          sectionId={uploadTarget.sectionId}
          startingPosition={uploadTarget.startingPosition}
          isOpen={true}
          onClose={() => setUploadTarget(null)}
          onSuccess={handleUploadSuccess}
        />
      )}

      {uploadTarget?.kind === 'video' && (
        <VideoUploadModal
          classId={classId}
          placement={placementReady ? { sectionId: uploadTarget.sectionId, startingPosition: uploadTarget.startingPosition } : undefined}
          isOpen={true}
          onClose={() => setUploadTarget(null)}
          onSuccess={handleUploadSuccess}
        />
      )}
    </div>
  );
}
