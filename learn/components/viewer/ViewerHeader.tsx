'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ProfileMenu } from '@/components/ProfileMenu';
import { SplitIcon } from '@/components/viewer/ContentNavigator';

interface ViewerHeaderProps {
  /** "Reader" for PDFs, "Viewer" for videos. */
  appLabel: string;
  className: string;
  classHref: string;
  title: string;
  splitOpen: boolean;
  /** Label for what the split button picks, e.g. "a PDF". */
  splitPickLabel: string;
  picking: boolean;
  onStartPick: () => void;
  onSwapSplit: () => void;
  onCloseSplit: () => void;
  notesOpen: boolean;
  onToggleNotes: () => void;
  askAiOpen: boolean;
  onToggleAskAi: () => void;
}

const BUTTON_BASE =
  'inline-flex h-11 items-center gap-2 rounded-2xl border px-3 text-sm font-medium shadow-[0_12px_30px_rgba(28,25,23,0.08)] transition';
const BUTTON_ON = 'border-stone-900 bg-stone-900 text-stone-50';
const BUTTON_OFF = 'border-stone-200 bg-white/80 text-stone-700 hover:border-stone-300 hover:bg-white';

function HeaderToggle({
  active,
  label,
  onClick,
  icon,
  expanded,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  icon: ReactNode;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${BUTTON_BASE} ${active ? BUTTON_ON : BUTTON_OFF}`}
      aria-pressed={expanded === undefined ? active : undefined}
      aria-expanded={expanded}
      aria-haspopup={expanded === undefined ? undefined : 'menu'}
      title={label}
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

export function ViewerHeader({
  appLabel,
  className,
  classHref,
  title,
  splitOpen,
  splitPickLabel,
  picking,
  onStartPick,
  onSwapSplit,
  onCloseSplit,
  notesOpen,
  onToggleNotes,
  askAiOpen,
  onToggleAskAi,
}: ViewerHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const menuItem = (label: string, onSelect: () => void) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        setMenuOpen(false);
        onSelect();
      }}
      className="block w-full rounded-xl px-3 py-2 text-left text-sm text-stone-700 transition hover:bg-stone-100"
    >
      {label}
    </button>
  );

  return (
    <header className="z-30 flex-shrink-0 border-b border-stone-200/80 bg-[rgba(248,244,238,0.92)] backdrop-blur-xl">
      <div className="flex items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href={classHref}
            className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border border-stone-200 bg-white/80 text-stone-700 shadow-[0_12px_30px_rgba(28,25,23,0.08)] transition hover:border-stone-300 hover:bg-white"
            title="Back to class content"
            aria-label="Back to class content"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} d="M15 19l-7-7 7-7" />
            </svg>
          </Link>
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.28em] text-stone-500">
              <Link href="/dashboard" className="transition hover:text-stone-700">
                Smart Learn {appLabel}
              </Link>
              <span className="hidden h-1 w-1 rounded-full bg-stone-300 sm:block" />
              <Link href={classHref} className="hidden transition hover:text-stone-700 sm:block">
                {className}
              </Link>
            </div>
            <h1 className="mt-1 truncate text-lg font-semibold tracking-[-0.02em] text-stone-900 sm:text-2xl">{title}</h1>
          </div>
        </div>

        <div className="flex flex-shrink-0 items-center gap-2 sm:gap-3">
          <div ref={menuRef} className="relative">
            <HeaderToggle
              active={splitOpen || picking}
              label="Split"
              expanded={splitOpen ? menuOpen : undefined}
              onClick={() => (splitOpen ? setMenuOpen((current) => !current) : onStartPick())}
              icon={<SplitIcon className="h-4 w-4" />}
            />
            {menuOpen && splitOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full z-50 mt-2 w-52 rounded-[20px] border border-stone-200 bg-[rgba(255,253,249,0.98)] p-1.5 shadow-[0_24px_60px_rgba(28,25,23,0.16)]"
              >
                {menuItem(`Open ${splitPickLabel} instead…`, onStartPick)}
                {menuItem('Swap sides', onSwapSplit)}
                {menuItem('Close split', onCloseSplit)}
              </div>
            )}
          </div>
          <HeaderToggle
            active={notesOpen}
            label="Notes"
            onClick={onToggleNotes}
            icon={
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.9}
                  d="M7.75 4.75h7.5A1.75 1.75 0 0 1 17 6.5v11a1.75 1.75 0 0 1-1.75 1.75h-7.5A1.75 1.75 0 0 1 6 17.5v-11a1.75 1.75 0 0 1 1.75-1.75ZM9 8.25h6M9 12h6M9 15.75h3.5"
                />
              </svg>
            }
          />
          <HeaderToggle
            active={askAiOpen}
            label="Ask AI"
            onClick={onToggleAskAi}
            icon={
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.9}
                  d="M12 3l1.9 5.85h6.15l-4.98 3.62 1.9 5.85L12 14.7 7.03 18.32l1.9-5.85L3.95 8.85H10.1L12 3z"
                />
              </svg>
            }
          />
          <ProfileMenu />
        </div>
      </div>
    </header>
  );
}
