import type { ConceptStatus } from '@/lib/tutor/types';

/** Student-facing names and colors for concept statuses (the mastery map uses the same palette). */
export const STATUS_LABEL: Record<ConceptStatus, string> = {
  unknown: 'Not started',
  learning: 'Learning',
  mastered: 'Mastered',
  misconception: 'Misconception',
};

const BAR: Record<ConceptStatus, string> = {
  unknown: 'bg-slate-300',
  learning: 'bg-amber-400',
  mastered: 'bg-emerald-500',
  misconception: 'bg-rose-500',
};

const PILL: Record<ConceptStatus, string> = {
  unknown: 'bg-slate-100 text-slate-700 ring-slate-200',
  learning: 'bg-amber-50 text-amber-800 ring-amber-200',
  mastered: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  misconception: 'bg-rose-50 text-rose-800 ring-rose-200',
};

export function StatusDot({ status }: { status: ConceptStatus }) {
  return <span aria-hidden className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${BAR[status]}`} />;
}

export function StatusPill({ status }: { status: ConceptStatus }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${PILL[status]}`}>{STATUS_LABEL[status]}</span>;
}

export function MasteryBar({ status, mastery, className = '' }: { status: ConceptStatus; mastery: number; className?: string }) {
  const percent = Math.round(Math.max(0, Math.min(1, mastery)) * 100);
  return (
    <span
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-label={`Mastery ${percent}%`}
      className={`block h-1.5 overflow-hidden rounded-full bg-stone-200 ${className}`}
    >
      <span className={`block h-full rounded-full ${BAR[status]}`} style={{ width: `${percent}%` }} />
    </span>
  );
}

export const percent = (mastery: number) => `${Math.round(Math.max(0, Math.min(1, mastery)) * 100)}%`;
