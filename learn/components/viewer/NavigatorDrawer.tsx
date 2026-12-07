'use client';

import type { ReactNode } from 'react';

interface NavigatorDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}

/**
 * Left panel holder: inline and collapsible from `md` up, a slide-over drawer with a backdrop
 * below it. The edge tab toggles it.
 */
export function NavigatorDrawer({ open, onOpenChange, children }: NavigatorDrawerProps) {
  return (
    <>
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        className={`absolute top-1/2 z-30 inline-flex h-14 w-8 -translate-y-1/2 items-center justify-center rounded-r-2xl border border-l-0 border-stone-200 bg-white/92 text-stone-700 shadow-[0_12px_30px_rgba(28,25,23,0.14)] transition-[left,background-color,border-color] duration-300 hover:border-stone-300 hover:bg-white ${open ? 'left-[19rem]' : 'left-0'}`}
        aria-label={open ? 'Collapse class content panel' : 'Open class content panel'}
        aria-expanded={open}
        title={open ? 'Collapse class content' : 'Browse class content'}
      >
        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          {open ? (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} d="M15 19l-7-7 7-7" />
          ) : (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} d="M9 5l7 7-7 7" />
          )}
        </svg>
      </button>

      {open && (
        <button
          type="button"
          className="absolute inset-0 z-10 bg-stone-950/20 backdrop-blur-[1px] md:hidden"
          onClick={() => onOpenChange(false)}
          aria-label="Close class content panel"
        />
      )}

      <aside
        className={`absolute inset-y-0 left-0 z-20 flex w-[19rem] flex-col overflow-hidden bg-[rgba(247,243,236,0.98)] transition-[transform,width,opacity,box-shadow,border-color] duration-300 md:relative md:inset-y-auto md:left-auto md:z-0 md:flex-shrink-0 md:translate-x-0 ${open ? 'pointer-events-auto translate-x-0 border-r border-stone-200/80 opacity-100 shadow-[0_24px_60px_rgba(28,25,23,0.14)] md:w-[19rem] md:shadow-none' : 'pointer-events-none -translate-x-full border-r border-transparent opacity-100 md:w-0 md:translate-x-0 md:border-r-0 md:opacity-0 md:shadow-none'}`}
        aria-hidden={!open}
        inert={!open}
        aria-label="Class content"
      >
        <div className="flex h-full w-[19rem] min-h-0 flex-col">{children}</div>
      </aside>
    </>
  );
}
