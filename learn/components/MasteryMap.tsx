'use client';

import { useMemo } from 'react';
import { ConceptDagView } from '@/components/ConceptDagView';
import type { MasteryView } from '@/lib/tutor/api';
import type { ConceptGraphSpec, ConceptStatus } from '@/lib/tutor/types';

const STATUS_STYLE: Record<ConceptStatus, { fill: string; stroke: string; label: string }> = {
  unknown: { fill: '#e2e8f0', stroke: '#94a3b8', label: 'Not assessed' },
  learning: { fill: '#fde68a', stroke: '#d97706', label: 'Learning' },
  mastered: { fill: '#a7f3d0', stroke: '#059669', label: 'Mastered' },
  misconception: { fill: '#fecdd3', stroke: '#e11d48', label: 'Misconception' },
};

interface MasteryMapProps {
  spec: ConceptGraphSpec;
  mastery: MasteryView;
  /** Concepts the tutor is currently working on (target / probed prerequisite). */
  highlight?: string[];
  onConceptClick?: (conceptId: string) => void;
}

/** Prerequisite DAG, left (foundations) to right (advanced), colored by learner status. */
export function MasteryMap({ spec, mastery, highlight = [], onConceptClick }: MasteryMapProps) {
  const names = useMemo(() => new Map(spec.concepts.map((c) => [c.id, c.name])), [spec]);
  const focus = new Set(highlight);

  return (
    <div>
      <ConceptDagView
        spec={spec}
        ariaLabel="Concept mastery map"
        onNodeClick={onConceptClick}
        appearance={(id) => {
          const view = mastery[id] ?? { mastery: 0, status: 'unknown' as const };
          const style = STATUS_STYLE[view.status];
          const isFocus = focus.has(id);
          return {
            fill: style.fill,
            fillOpacity: 0.35 + 0.65 * view.mastery,
            stroke: isFocus ? '#0284c7' : style.stroke,
            strokeWidth: isFocus ? 3 : 1.2,
            progress: view.mastery,
            title: `${names.get(id) ?? id}: ${style.label}, mastery ${view.mastery.toFixed(2)}`,
          };
        }}
      />
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-600">
        {(Object.keys(STATUS_STYLE) as ConceptStatus[]).map((status) => (
          <li key={status} className="flex items-center gap-1.5">
            <span
              className="inline-block h-3 w-3 rounded"
              style={{ background: STATUS_STYLE[status].fill, border: `1px solid ${STATUS_STYLE[status].stroke}` }}
            />
            {STATUS_STYLE[status].label}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded border-2 border-sky-600" />
          Current focus
        </li>
      </ul>
    </div>
  );
}
