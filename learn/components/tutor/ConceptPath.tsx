import { MasteryBar, percent, StatusDot } from '@/components/tutor/conceptStatus';
import type { LearningPath, PathEntry, PathGroup } from '@/lib/tutor/learning-path';

const GROUPS: Array<{ group: PathGroup; title: string; hint: string; collapsed?: boolean }> = [
  { group: 'attention', title: 'Needs attention', hint: 'Your answers suggest a misconception here.' },
  { group: 'next', title: 'Up next', hint: 'Everything these build on is mastered.' },
  { group: 'progress', title: 'In progress', hint: 'Started, but something they build on is not mastered yet.' },
  { group: 'mastered', title: 'Mastered', hint: '' },
  { group: 'later', title: 'Later', hint: 'Unlocks once you master what these build on.', collapsed: true },
];

interface ConceptPathProps {
  path: LearningPath;
  selected: string | null;
  onSelect: (conceptId: string) => void;
}

/** The concepts as a learning path, grouped by what the student should do with them. */
export function ConceptPath({ path, selected, onSelect }: ConceptPathProps) {
  return (
    <div className="space-y-4">
      {GROUPS.map(({ group, title, hint, collapsed }) => {
        const entries = path.groups[group];
        if (entries.length === 0) return null;
        const list = (
          <ul className="mt-1.5 space-y-1">
            {entries.map((entry) => (
              <li key={entry.id}>
                <ConceptRow entry={entry} selected={selected === entry.id} onSelect={onSelect} />
              </li>
            ))}
          </ul>
        );
        const heading = (
          <>
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-stone-600">{title}</span>
            <span className="ml-1.5 text-xs text-stone-400">{entries.length}</span>
          </>
        );
        return collapsed ? (
          <details key={group} className="group">
            <summary className="cursor-pointer select-none list-none">
              {heading}
              <span className="ml-2 text-xs text-sky-700 group-open:hidden">Show</span>
            </summary>
            {hint && <p className="mt-0.5 text-xs text-stone-500">{hint}</p>}
            {list}
          </details>
        ) : (
          <section key={group} aria-label={title}>
            <h3>{heading}</h3>
            {hint && <p className="mt-0.5 text-xs text-stone-500">{hint}</p>}
            {list}
          </section>
        );
      })}
    </div>
  );
}

function ConceptRow({ entry, selected, onSelect }: { entry: PathEntry; selected: boolean; onSelect: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(entry.id)}
      aria-pressed={selected}
      className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm transition ${
        selected ? 'border-sky-500 bg-sky-50' : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50'
      }`}
    >
      <StatusDot status={entry.status} />
      <span className="min-w-0 flex-1 truncate text-slate-900">{entry.name}</span>
      {entry.questionCount > 0 && (
        <span className="hidden text-xs text-stone-500 sm:inline" title={`${entry.questionCount} practice questions`}>
          {entry.questionCount} Q
        </span>
      )}
      <span className="flex w-20 shrink-0 items-center gap-1.5">
        <MasteryBar status={entry.status} mastery={entry.mastery} className="flex-1" />
        <span className="w-8 text-right text-xs tabular-nums text-stone-500">{percent(entry.mastery)}</span>
      </span>
    </button>
  );
}
