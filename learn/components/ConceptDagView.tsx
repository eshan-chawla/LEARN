'use client';

import { useId, useMemo } from 'react';
import { layoutSpecTolerant } from '@/lib/tutor/dag-layout';
import type { ConceptGraphSpec } from '@/lib/tutor/types';

export const NODE_W = 150;
export const NODE_H = 38;
const COL_GAP = 46;
const ROW_GAP = 14;
const PAD = 12;

export interface NodeAppearance {
  fill: string;
  stroke: string;
  /** 0–1; defaults to 1. */
  fillOpacity?: number;
  strokeWidth?: number;
  dashed?: boolean;
  /** 0–1 progress bar along the bottom edge (mastery); omitted = no bar. */
  progress?: number;
  /** Briefly pulse the node (e.g. just mastered). */
  pulse?: boolean;
  /** Tooltip text. */
  title: string;
}

interface ConceptDagViewProps {
  spec: Pick<ConceptGraphSpec, 'concepts' | 'edges'>;
  appearance: (conceptId: string) => NodeAppearance;
  /** Draw an edge dashed (e.g. a low-confidence AI suggestion). */
  edgeDashed?: (edge: { from: string; to: string }) => boolean;
  onNodeClick?: (conceptId: string) => void;
  ariaLabel: string;
  emptyMessage?: string;
}

/**
 * Prerequisite DAG drawn left (foundations) to right (advanced). Pure rendering: callers decide
 * how each node looks. Tolerates broken drafts (cycles, unknown edges) so the editor can preview
 * a graph while it is being fixed.
 */
export function ConceptDagView({ spec, appearance, edgeDashed, onNodeClick, ariaLabel, emptyMessage }: ConceptDagViewProps) {
  const markerId = `dag-arrow-${useId().replace(/:/g, '')}`;
  const { nodes, width, height } = useMemo(() => {
    const layout = layoutSpecTolerant(spec);
    if (layout.length === 0) return { nodes: new Map<string, { x: number; y: number }>(), width: 0, height: 0 };
    const layers = Math.max(...layout.map((n) => n.layer)) + 1;
    const rows = Math.max(...layout.map((n) => n.order)) + 1;
    return {
      nodes: new Map(
        layout.map((n) => [n.id, { x: PAD + n.layer * (NODE_W + COL_GAP), y: PAD + n.order * (NODE_H + ROW_GAP) }])
      ),
      width: PAD * 2 + layers * NODE_W + (layers - 1) * COL_GAP,
      height: PAD * 2 + rows * NODE_H + (rows - 1) * ROW_GAP,
    };
  }, [spec]);
  const names = useMemo(() => new Map(spec.concepts.map((c) => [c.id, c.name])), [spec]);

  if (nodes.size === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-6 text-center text-sm text-stone-500">
        {emptyMessage ?? 'No concepts yet.'}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-2xl border border-stone-200 bg-white">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} className="block">
        <defs>
          <marker id={markerId} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0,0 L8,4 L0,8 z" fill="#94a3b8" />
          </marker>
        </defs>
        {spec.edges.map((edge, index) => {
          const from = nodes.get(edge.from);
          const to = nodes.get(edge.to);
          if (!from || !to || edge.from === edge.to) return null;
          const x1 = from.x + NODE_W;
          const y1 = from.y + NODE_H / 2;
          const x2 = to.x;
          const y2 = to.y + NODE_H / 2;
          const mid = (x1 + x2) / 2;
          return (
            <path
              key={`${edge.from}->${edge.to}-${index}`}
              d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`}
              fill="none"
              stroke="#cbd5e1"
              strokeWidth={1.2}
              strokeDasharray={edgeDashed?.(edge) ? '4 3' : undefined}
              markerEnd={`url(#${markerId})`}
            />
          );
        })}
        {[...nodes.entries()].map(([id, pos]) => {
          const look = appearance(id);
          const name = names.get(id) || id;
          const clickable = Boolean(onNodeClick);
          return (
            <g
              key={id}
              transform={`translate(${pos.x},${pos.y})`}
              onClick={clickable ? () => onNodeClick!(id) : undefined}
              onKeyDown={
                clickable
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onNodeClick!(id);
                      }
                    }
                  : undefined
              }
              role={clickable ? 'button' : undefined}
              tabIndex={clickable ? 0 : undefined}
              className={[clickable ? 'cursor-pointer outline-none' : '', look.pulse ? 'animate-pulse' : ''].join(' ').trim() || undefined}
            >
              <title>{look.title}</title>
              <rect
                width={NODE_W}
                height={NODE_H}
                rx={10}
                fill={look.fill}
                fillOpacity={look.fillOpacity ?? 1}
                stroke={look.stroke}
                strokeWidth={look.strokeWidth ?? 1.2}
                strokeDasharray={look.dashed ? '5 3' : undefined}
              />
              {look.progress !== undefined && (
                <rect x={8} y={NODE_H - 7} width={(NODE_W - 16) * Math.max(0, Math.min(1, look.progress))} height={3} rx={1.5} fill={look.stroke} />
              )}
              <text x={NODE_W / 2} y={NODE_H / 2 + 1} textAnchor="middle" fontSize={11} fill="#0f172a">
                {name.length > 22 ? `${name.slice(0, 21)}…` : name}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
