'use client';

import type { ReactNode } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import { safeLocalStorage } from '@/lib/viewer/storage';

type Orientation = 'horizontal' | 'vertical';

interface SplitLayoutProps {
  /** Main item. Always rendered in the same place so a playing video is never remounted. */
  primary: ReactNode;
  /** Item opened beside the main one, if any. */
  item: ReactNode | null;
  /** Notes editor, if open. Stacked under `item` when both are open. */
  notes: ReactNode | null;
  /** Side by side on wide screens, stacked on narrow ones. */
  orientation: Orientation;
}

function ResizeHandle({ orientation, label }: { orientation: Orientation; label: string }) {
  const horizontal = orientation === 'horizontal';
  return (
    <Separator
      aria-label={label}
      className={`group/sep flex flex-shrink-0 items-center justify-center rounded-full outline-none ${horizontal ? 'w-3 cursor-col-resize' : 'h-3 cursor-row-resize'}`}
    >
      <span
        className={`rounded-full bg-stone-300 transition-colors group-hover/sep:bg-stone-500 group-focus-visible/sep:bg-sky-500 group-data-[separator=active]/sep:bg-sky-500 ${horizontal ? 'h-16 w-1' : 'h-1 w-16'}`}
      />
    </Separator>
  );
}

/**
 * Main pane plus an optional second column (an item and/or notes), resizable with the mouse,
 * touch or keyboard. Children keep fixed positions (absent ones render as `false`), so opening,
 * closing or resizing a pane never remounts the others.
 */
export function SplitLayout({ primary, item, notes, orientation }: SplitLayoutProps) {
  const hasItem = item !== null;
  const hasNotes = notes !== null;
  const hasSecondary = hasItem || hasNotes;

  const outerIds = hasSecondary ? ['primary', 'secondary'] : ['primary'];
  const innerIds = [...(hasItem ? ['split-item'] : []), ...(hasNotes ? ['notes'] : [])];
  const outerLayout = useDefaultLayout({ id: `viewer-split-${orientation}`, panelIds: outerIds, storage: safeLocalStorage });
  const innerLayout = useDefaultLayout({ id: 'viewer-split-secondary', panelIds: innerIds, storage: safeLocalStorage });

  const horizontal = orientation === 'horizontal';

  return (
    <Group
      orientation={orientation}
      defaultLayout={outerLayout.defaultLayout}
      onLayoutChanged={outerLayout.onLayoutChanged}
      className="h-full w-full"
    >
      {/* Stacked on phones, the main pane (usually a video) starts at ~40% of the height, never below 30%. */}
      <Panel
        id="primary"
        defaultSize={hasSecondary ? (horizontal ? '60%' : '40%') : '100%'}
        minSize={horizontal ? 320 : '30%'}
        className="min-h-0 min-w-0"
      >
        {primary}
      </Panel>
      {hasSecondary && <ResizeHandle orientation={orientation} label="Resize split view" />}
      {hasSecondary && (
        <Panel id="secondary" defaultSize={horizontal ? '40%' : '60%'} minSize={horizontal ? 280 : 160} className="min-h-0 min-w-0">
          <Group
            orientation="vertical"
            defaultLayout={innerLayout.defaultLayout}
            onLayoutChanged={innerLayout.onLayoutChanged}
            className="h-full w-full"
          >
            {hasItem && (
              <Panel id="split-item" defaultSize={hasNotes ? '60%' : '100%'} minSize={140} className="min-h-0 min-w-0">
                {item}
              </Panel>
            )}
            {hasItem && hasNotes && <ResizeHandle orientation="vertical" label="Resize notes" />}
            {hasNotes && (
              <Panel id="notes" defaultSize={hasItem ? '40%' : '100%'} minSize={140} className="min-h-0 min-w-0">
                {notes}
              </Panel>
            )}
          </Group>
        </Panel>
      )}
    </Group>
  );
}
