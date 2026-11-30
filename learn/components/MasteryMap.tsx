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

const READY_STROKE = '#0284c7';

interface MasteryMapProps {
  spec: ConceptGraphSpec;
  mastery: MasteryView;
  /** Concepts the tutor is currently working on (target / probed prerequisite). */
  highlight?: string[];
  /** Concepts to pulse briefly (e.g. just mastered in a quiz). */
  pulse?: string[];
  /** Concept selected in the map (drawn with a thick outline). */
  selected?: string | null;
  onConceptClick?: (conceptId: string) => void;
}

/**
 * Ready to learn (zone of proximal development): not mastered and every prerequisite mastered.
 * Mirrors isInZpd() in lib/tutor/policy.ts, computed from the mastery view.
 */
export function readyConcepts(spec: ConceptGraphSpec, mastery: MasteryView): Set<string> {
  const isMastered = (id: string) => mastery[id]?.status === 'mastered';
  const prerequisites = new Map<string, string[]>();
  for (const edge of spec.edges) prerequisites.set(edge.to, [...(prerequisites.get(edge.to) ?? []), edge.from]);
  return new Set(
    spec.concepts.map((c) => c.id).filter((id) => !isMastered(id) && (prerequisites.get(id) ?? []).every(isMastered))
  );
}

/** Prerequisite DAG, left (foundations) to right (advanced), colored by learner status. */
export function MasteryMap({ spec, mastery, highlight = [], pulse = [], selected = null, onConceptClick }: MasteryMapProps) {
  const names = useMemo(() => new Map(spec.concepts.map((c) => [c.id, c.name])), [spec]);
  const ready = useMemo(() => readyConcepts(spec, mastery), [spec, mastery]);
  const focus = new Set(highlight);
  const pulsing = new Set(pulse);

  return (
    <div>
      <ConceptDagView
        spec={spec}
        ariaLabel="Concept mastery map"
        onNodeClick={onConceptClick}
        appearance={(id) => {
          const view = mastery[id] ?? { mastery: 0, status: 'unknown' as const };
          const style = STATUS_STYLE[view.status];
          const isFocus = focus.has(id) || selected === id;
          // Misconceptions keep their red outline; "ready" marks unassessed/learning concepts.
          const isReady = ready.has(id) && (view.status === 'unknown' || view.status === 'learning');
          return {
            fill: style.fill,
            fillOpacity: 0.35 + 0.65 * view.mastery,
            stroke: isFocus || isReady ? READY_STROKE : style.stroke,
            strokeWidth: isFocus ? 3 : isReady ? 1.8 : 1.2,
            dashed: isReady && !isFocus,
            progress: view.mastery,
            pulse: pulsing.has(id),
            title: `${names.get(id) ?? id}: ${style.label}${isReady ? ', ready to learn' : ''}, mastery ${view.mastery.toFixed(2)}`,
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
          <span className="inline-block h-3 w-3 rounded border-2 border-dashed border-sky-600" />
          Ready to learn
        </li>
        <li className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded border-2 border-sky-600" />
          Current focus
        </li>
      </ul>
    </div>
  );
}
