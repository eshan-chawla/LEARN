'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getErrorMessage } from '@/lib/utils';
import { loadRecordingsWithPlacement } from '@/lib/class-content/load';
import { buildContentTree, type ContentTree, type TreeBookRow, type TreeSectionRow, type TreeVideoRow } from '@/lib/class-content/tree';

interface ClassContentData {
  sections: TreeSectionRow[];
  books: TreeBookRow[];
  videos: TreeVideoRow[];
}

const VIDEO_COLUMNS = 'id, title, duration, processing_status, uploaded_at';

/**
 * Last loaded content per class. Moving between a class's PDFs and videos remounts the viewer, so
 * this lets the navigator show straight away while it refreshes in the background.
 */
const contentCache = new Map<string, ClassContentData>();

async function fetchClassContent(classId: string): Promise<ClassContentData> {
  const [sectionsResult, booksResult, videosResult] = await Promise.all([
    supabase.from('book_sections').select('id, title, position').eq('class_id', classId),
    supabase.from('books').select('id, title, section_id, position, uploaded_at, processing_status').eq('class_id', classId),
    loadRecordingsWithPlacement<Omit<TreeVideoRow, 'section_id' | 'position'>>(supabase, classId, VIDEO_COLUMNS),
  ]);
  if (sectionsResult.error) throw sectionsResult.error;
  if (booksResult.error) throw booksResult.error;

  return {
    sections: (sectionsResult.data ?? []) as TreeSectionRow[],
    books: (booksResult.data ?? []) as TreeBookRow[],
    videos: videosResult.rows,
  };
}

/** A class's sections, PDFs and videos as a tree, for the viewer's content navigator. */
export function useClassContent(classId: string | null) {
  const [data, setData] = useState<{ classId: string; content: ClassContentData } | null>(() => {
    const cached = classId ? contentCache.get(classId) : undefined;
    return classId && cached ? { classId, content: cached } : null;
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    if (!classId) return;
    setLoading(true);
    try {
      const content = await fetchClassContent(classId);
      contentCache.set(classId, content);
      setData({ classId, content });
      setError(null);
    } catch (loadError) {
      console.error('Error loading class content:', loadError);
      setError(getErrorMessage(loadError, 'Failed to load class content'));
    } finally {
      setLoading(false);
    }
  }, [classId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const current = data && data.classId === classId ? data.content : classId ? contentCache.get(classId) ?? null : null;
  const tree = useMemo<ContentTree | null>(
    () => (current ? buildContentTree(current.sections, current.books, current.videos) : null),
    [current]
  );

  return {
    tree,
    /** True only while nothing (not even cached content) is available to show. */
    loading: tree === null && (loading || (classId !== null && error === null)),
    error: tree === null ? error : null,
    reload,
  };
}
