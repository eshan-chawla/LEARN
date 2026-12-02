import type { LearningPath } from '@/lib/tutor/learning-path';

interface LearningProgressProps {
  path: LearningPath;
  recommendedName: string | null;
  totalQuestions: number;
  quizBusy: boolean;
  onContinue: () => void;
  onQuiz: () => void;
}

/** Top of the Tutor page: overall progress and the one or two things to do next. */
export function LearningProgress({ path, recommendedName, totalQuestions, quizBusy, onContinue, onQuiz }: LearningProgressProps) {
  const share = path.total > 0 ? path.mastered / path.total : 0;
  const { attention, next, progress } = path.groups;
  const stats = [
    attention.length > 0 && { label: `${attention.length} need${attention.length === 1 ? 's' : ''} attention`, tone: 'text-rose-700' },
    next.length > 0 && { label: `${next.length} ready to learn`, tone: 'text-sky-700' },
    progress.length > 0 && { label: `${progress.length} in progress`, tone: 'text-amber-700' },
  ].filter(Boolean) as Array<{ label: string; tone: string }>;

  return (
    <section className="rounded-[24px] border border-stone-200 bg-white/90 p-4 sm:p-5" aria-label="Your progress">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-stone-600">Your progress</p>
          <p className="mt-0.5 text-lg font-semibold text-slate-950">
            {path.mastered} of {path.total} concepts mastered
          </p>
          <div
            className="mt-2 h-2 max-w-md overflow-hidden rounded-full bg-stone-200"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={path.total}
            aria-valuenow={path.mastered}
            aria-label="Concepts mastered"
          >
            <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${Math.round(share * 100)}%` }} />
          </div>
          {stats.length > 0 && (
            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
              {stats.map((stat) => (
                <span key={stat.label} className={stat.tone}>
                  {stat.label}
                </span>
              ))}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {recommendedName ? (
            <button
              type="button"
              onClick={onContinue}
              className="rounded-xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              {attention.length > 0 ? 'Review' : 'Continue'}: {recommendedName}
            </button>
          ) : (
            <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-900 ring-1 ring-emerald-200">Every concept mastered. Nice work!</p>
          )}
          {totalQuestions > 0 && (
            <button
              type="button"
              onClick={onQuiz}
              disabled={quizBusy}
              className="rounded-xl border border-sky-300 bg-sky-50 px-4 py-2 text-sm font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-40"
            >
              Quiz me
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
