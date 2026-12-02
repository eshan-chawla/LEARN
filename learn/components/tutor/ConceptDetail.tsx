import { MasteryBar, percent, StatusPill } from '@/components/tutor/conceptStatus';
import type { MasteryView } from '@/lib/tutor/api';
import type { ConceptSpec } from '@/lib/tutor/types';

interface LinkedConcept {
  id: string;
  name: string;
  mastered: boolean;
}

interface ConceptDetailProps {
  concept: ConceptSpec;
  view: MasteryView[string] | undefined;
  ready: boolean;
  prerequisites: LinkedConcept[];
  unlocks: LinkedConcept[];
  questionCount: number;
  quizBusy: boolean;
  onSelect: (conceptId: string) => void;
  onLearn: () => void;
  onPractice: () => void;
  onDiscussMisconception: (description: string) => void;
  onClose: () => void;
}

/** One concept: what it is, how the student is doing, what it builds on, and what to do next. */
export function ConceptDetail({
  concept,
  view,
  ready,
  prerequisites,
  unlocks,
  questionCount,
  quizBusy,
  onSelect,
  onLearn,
  onPractice,
  onDiscussMisconception,
  onClose,
}: ConceptDetailProps) {
  const status = view?.status ?? 'unknown';
  const mastery = view?.mastery ?? 0;
  const descriptions = new Map((concept.misconceptions ?? []).map((m) => [m.id, m.description]));
  const misconceptions = (view?.misconceptions ?? []).filter((id) => descriptions.has(id)).map((id) => ({ id, description: descriptions.get(id)! }));
  const missing = prerequisites.filter((p) => !p.mastered);

  return (
    <section className="rounded-[24px] border border-sky-200 bg-white p-4 text-sm shadow-sm" aria-label={concept.name}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-950">{concept.name || concept.id}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <StatusPill status={status} />
            {ready && status !== 'misconception' && (
              <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800 ring-1 ring-sky-200">Ready to learn</span>
            )}
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close concept" className="rounded-full px-2 text-lg leading-none text-stone-400 hover:text-slate-900">
          ×
        </button>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <MasteryBar status={status} mastery={mastery} className="flex-1" />
        <span className="text-xs tabular-nums text-stone-600">{percent(mastery)} mastery</span>
      </div>

      {concept.description && <p className="mt-3 leading-relaxed text-slate-700">{concept.description}</p>}

      {misconceptions.map((m) => (
        <div key={m.id} className="mt-3 rounded-xl bg-rose-50 p-3 ring-1 ring-rose-200">
          <p className="text-xs font-semibold uppercase tracking-wide text-rose-800">Possible misconception</p>
          <p className="mt-1 text-rose-950">
            Your answers suggest you may think that {m.description.replace(/[.!?]$/, '')}.
          </p>
          <button
            type="button"
            onClick={() => onDiscussMisconception(m.description)}
            className="mt-2 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
          >
            Discuss with tutor
          </button>
        </div>
      ))}

      {prerequisites.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Builds on</p>
          <ConceptChips concepts={prerequisites} onSelect={onSelect} />
          {missing.length > 0 && status !== 'mastered' && (
            <p className="mt-1 text-xs text-stone-500">
              Tip: master {missing.map((p) => p.name).join(', ')} first; this concept will make more sense.
            </p>
          )}
        </div>
      )}
      {unlocks.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Unlocks</p>
          <ConceptChips concepts={unlocks} onSelect={onSelect} />
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={onLearn} className="rounded-xl bg-slate-950 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800">
          Learn with tutor
        </button>
        <button
          type="button"
          onClick={onPractice}
          disabled={questionCount === 0 || quizBusy}
          className="rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-40"
        >
          {questionCount === 0 ? 'No practice questions yet' : `Practice (${Math.min(questionCount, 3)} questions)`}
        </button>
      </div>
    </section>
  );
}

function ConceptChips({ concepts, onSelect }: { concepts: LinkedConcept[]; onSelect: (id: string) => void }) {
  return (
    <div className="mt-1 flex flex-wrap gap-1.5">
      {concepts.map((c) => (
        <button
          key={c.id}
          type="button"
          onClick={() => onSelect(c.id)}
          className={`rounded-full px-2.5 py-1 text-xs ring-1 ${
            c.mastered ? 'bg-emerald-50 text-emerald-900 ring-emerald-200' : 'bg-white text-slate-800 ring-stone-300 hover:bg-stone-50'
          }`}
        >
          {c.name}
          {c.mastered ? ' ✓' : ''}
        </button>
      ))}
    </div>
  );
}
