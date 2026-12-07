'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getErrorMessage } from '@/lib/utils';
import { useAutosave } from '@/hooks/useAutosave';

/**
 * Background (keepalive) saves still in flight, by class. Moving between pages remounts the
 * editor; the next load waits for these so it never shows text older than what was just typed.
 */
const pendingBackgroundSaves = new Map<string, Promise<unknown>>();

interface UseClassNoteOptions {
  classId: string | null;
  userId: string | null;
  /** Load only once this is true (e.g. after the user's class role is known). */
  enabled?: boolean;
  /** Debounce before an edit is saved. */
  delay?: number;
}

/**
 * The signed-in user's markdown note for a class (one note per user per class), with debounced
 * autosave. Unsaved edits are also sent with a keepalive request when the tab is hidden or closed,
 * when the class changes, and when the component using the hook unmounts.
 */
export function useClassNote({ classId, userId, enabled = true, delay = 1500 }: UseClassNoteOptions) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [savedContent, setSavedContent] = useState('');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  /** The class whose note is currently in the editor; saves always go to this class. */
  const noteClassIdRef = useRef<string | null>(null);
  const noteUserIdRef = useRef<string | null>(null);
  const latestContentRef = useRef('');
  const persistedContentRef = useRef('');
  const accessTokenRef = useRef<string | null>(null);

  const onSave = useCallback(async (content: string) => {
    const noteClassId = noteClassIdRef.current;
    const noteUserId = noteUserIdRef.current;
    if (!noteClassId || !noteUserId) throw new Error('Notes are still loading');

    const { data, error } = await supabase
      .from('notes')
      .upsert({ class_id: noteClassId, user_id: noteUserId, content }, { onConflict: 'class_id,user_id' })
      .select('content, updated_at')
      .single();
    if (error || !data) throw error || new Error('Failed to save note');

    if (noteClassIdRef.current === noteClassId) {
      persistedContentRef.current = content;
      setSavedContent(content);
      setUpdatedAt((data as { updated_at: string | null }).updated_at ?? null);
    }
  }, []);

  const { value, setValue, resetValue, status, error: saveError, save } = useAutosave({ onSave, delay });

  /** Fire-and-forget save that survives the page going away. */
  const saveInBackground = useCallback(() => {
    const noteClassId = noteClassIdRef.current;
    const token = accessTokenRef.current;
    const content = latestContentRef.current;
    if (!noteClassId || !token || content === persistedContentRef.current) return;

    persistedContentRef.current = content;
    const request = fetch('/api/notes/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ classId: noteClassId, content }),
      keepalive: true,
    }).catch((backgroundError) => {
      console.error('Background note save error:', backgroundError);
    });
    pendingBackgroundSaves.set(noteClassId, request);
    void request.finally(() => {
      if (pendingBackgroundSaves.get(noteClassId) === request) pendingBackgroundSaves.delete(noteClassId);
    });
  }, []);

  // Keep the token for keepalive saves current across refreshes.
  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (active) accessTokenRef.current = session?.access_token ?? null;
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      accessTokenRef.current = session?.access_token ?? null;
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!enabled || !classId || !userId) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setLoadError(null);
      await pendingBackgroundSaves.get(classId);
      if (cancelled) return;
      const { data, error } = await supabase
        .from('notes')
        .select('content, updated_at')
        .eq('class_id', classId)
        .eq('user_id', userId)
        .maybeSingle();
      if (cancelled) return;

      if (error) {
        console.error('Error loading notes:', error);
        setLoadError(getErrorMessage(error, 'Failed to load notes'));
        setLoading(false);
        return;
      }

      const content = (data as { content: string | null } | null)?.content ?? '';
      noteClassIdRef.current = classId;
      noteUserIdRef.current = userId;
      latestContentRef.current = content;
      persistedContentRef.current = content;
      resetValue(content);
      setSavedContent(content);
      setUpdatedAt((data as { updated_at: string | null } | null)?.updated_at ?? null);
      setLoadedFor(classId);
      setLoading(false);
    };
    void load();

    return () => {
      cancelled = true;
      // Leaving this class (or unmounting): don't lose edits still waiting for the debounce.
      saveInBackground();
      noteClassIdRef.current = null;
    };
  }, [classId, enabled, resetValue, saveInBackground, userId]);

  useEffect(() => {
    const handleHide = (event: Event) => {
      if (event.type === 'visibilitychange' && document.visibilityState !== 'hidden') return;
      saveInBackground();
    };
    window.addEventListener('pagehide', handleHide);
    document.addEventListener('visibilitychange', handleHide);
    return () => {
      window.removeEventListener('pagehide', handleHide);
      document.removeEventListener('visibilitychange', handleHide);
    };
  }, [saveInBackground]);

  const setContent = useCallback(
    (next: string) => {
      latestContentRef.current = next;
      setValue(next);
    },
    [setValue]
  );

  const ready = enabled && classId !== null && loadedFor === classId && !loading;

  return {
    value,
    setValue: setContent,
    /** Saves now instead of waiting for the debounce. */
    save,
    status,
    saveError,
    loadError,
    loading: enabled && classId !== null && !ready && loadError === null,
    ready,
    hasUnsavedChanges: ready && value !== savedContent,
    updatedAt,
  };
}
