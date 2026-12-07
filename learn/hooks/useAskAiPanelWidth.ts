'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import { readStorage, writeStorage } from '@/lib/viewer/storage';

const DEFAULT_WIDTH = 384;
const MIN_WIDTH = 320;
const MAX_WIDTH = 720;
/** The viewer area keeps at least this much room. */
const MIN_VIEWER_WIDTH = 420;
const STORAGE_KEY = 'smart-learn-book-ask-ai-width';

function clampWidth(width: number) {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, width));
}

/** Width of the right-hand Ask AI panel, resized by dragging its left edge and remembered. */
export function useAskAiPanelWidth(layoutRef: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(() => {
    const stored = Number(readStorage('local', STORAGE_KEY));
    return Number.isFinite(stored) && stored > 0 ? clampWidth(stored) : DEFAULT_WIDTH;
  });
  const [resizing, setResizing] = useState(false);
  const pendingWidthRef = useRef(width);
  const frameRef = useRef<number | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => writeStorage('local', STORAGE_KEY, String(width)), [width]);

  useEffect(
    () => () => {
      cleanupRef.current?.();
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
    },
    []
  );

  const onResizeStart = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      setResizing(true);

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const bounds = layoutRef.current?.getBoundingClientRect();
        if (!bounds) return;

        const maxAvailable = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, bounds.width - MIN_VIEWER_WIDTH));
        pendingWidthRef.current = Math.max(MIN_WIDTH, Math.min(maxAvailable, bounds.right - moveEvent.clientX));

        if (frameRef.current !== null) return;
        frameRef.current = window.requestAnimationFrame(() => {
          frameRef.current = null;
          setWidth(pendingWidthRef.current);
        });
      };

      const handleMouseUp = () => {
        if (frameRef.current !== null) {
          window.cancelAnimationFrame(frameRef.current);
          frameRef.current = null;
        }
        setWidth(pendingWidthRef.current);
        setResizing(false);
        document.body.style.removeProperty('cursor');
        document.body.style.removeProperty('user-select');
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
        cleanupRef.current = null;
      };

      pendingWidthRef.current = width;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
      cleanupRef.current = handleMouseUp;
    },
    [layoutRef, width]
  );

  return { width, resizing, onResizeStart };
}
