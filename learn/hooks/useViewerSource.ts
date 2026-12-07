'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { ViewerItemRef } from '@/lib/viewer/split';

/** A PDF or video ready to show: title, class, and a short-lived URL for the file. */
export interface ViewerSource extends ViewerItemRef {
  title: string;
  classId: string;
  className: string;
  classSlug: string | null;
  /** Signed URL for the PDF or the video. */
  url: string;
  status: string;
}

interface BookResponse {
  book: { id: string; title: string; class_id: string; processing_status: string };
  pdfUrl: string;
  className: string;
  classSlug: string | null;
}

interface RecordingResponse {
  recording: { id: string; title: string; class_id: string; processing_status: string };
  videoUrl: string;
  className: string;
  classSlug: string | null;
}

async function fetchViewerSource(item: ViewerItemRef): Promise<ViewerSource> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('No authentication token');

  const path = item.kind === 'book' ? `/api/books/${item.id}` : `/api/recordings/${item.id}`;
  const response = await fetch(path, { headers: { Authorization: `Bearer ${session.access_token}` } });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const fallback = item.kind === 'book' ? 'Failed to load book' : 'Failed to load recording';
    throw new Error((payload as { error?: string } | null)?.error || fallback);
  }

  if (item.kind === 'book') {
    const data = payload as BookResponse;
    if (data.book.processing_status === 'processing') {
      throw new Error('This book is currently being processed. Please check back in a few minutes.');
    }
    return {
      kind: 'book',
      id: data.book.id,
      title: data.book.title,
      classId: data.book.class_id,
      className: data.className,
      classSlug: data.classSlug,
      url: data.pdfUrl,
      status: data.book.processing_status,
    };
  }

  const data = payload as RecordingResponse;
  return {
    kind: 'video',
    id: data.recording.id,
    title: data.recording.title,
    classId: data.recording.class_id,
    className: data.className,
    classSlug: data.classSlug,
    url: data.videoUrl,
    status: data.recording.processing_status,
  };
}

/**
 * Loads a PDF or video for the viewer. A loaded source is kept while it is refetched (e.g. Retry),
 * so the player stays mounted and playback isn't restarted.
 */
export function useViewerSource(item: ViewerItemRef | null, userId: string | null) {
  const kind = item?.kind ?? null;
  const id = item?.id ?? null;
  const [state, setState] = useState<{ key: string; source: ViewerSource } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const key = kind && id ? `${kind}:${id}` : null;

  const load = useCallback(async () => {
    if (!kind || !id) return;
    const requestKey = `${kind}:${id}`;
    setLoading(true);
    try {
      const source = await fetchViewerSource({ kind, id });
      setState({ key: requestKey, source });
      setError(null);
    } catch (loadError) {
      console.error(`Error loading ${kind}:`, loadError);
      setError({ key: requestKey, message: loadError instanceof Error ? loadError.message : `Failed to load ${kind}` });
    } finally {
      setLoading(false);
    }
  }, [id, kind]);

  useEffect(() => {
    if (userId) void load();
  }, [load, userId]);

  const source = state && state.key === key ? state.source : null;
  return {
    source,
    error: error && error.key === key ? error.message : null,
    loading: loading || (source === null && error === null),
    reload: load,
  };
}
