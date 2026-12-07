'use client';

import { useCallback, useSyncExternalStore } from 'react';

/** Live result of a CSS media query; `serverValue` is used for the server render and hydration. */
export function useMediaQuery(query: string, serverValue = true) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query]
  );

  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => serverValue
  );
}

/** Tailwind's `md` breakpoint. */
export const DESKTOP_QUERY = '(min-width: 768px)';
