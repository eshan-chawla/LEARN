import type { ConceptGraph } from '@/lib/tutor/concept-graph';
import { expectedInformationGain, getConceptState } from '@/lib/tutor/learner-state';
import { isInZpd } from '@/lib/tutor/policy';
import type { LearnerState } from '@/lib/tutor/types';

/** An approved question as students get it (no answer fields). */
export interface QuizItemPublic {
  id: string;
  conceptId: string;
  stem: string;
  options: string[];
}

export interface RecentAttempt {
  itemId: string;
  conceptId: string;
  sessionId: string | null;
}

/** Items answered in the student's last RECENT_WINDOW attempts are held back while others remain. */
export const RECENT_WINDOW = 20;

export interface SelectArgs {
  graph: ConceptGraph;
  state: LearnerState;
  items: QuizItemPublic[];
  /** The student's attempts in this class, newest first. */
  recentAttempts: RecentAttempt[];
  sessionId: string;
  /** Focused session: only this concept. Adaptive otherwise. */
  focusConceptId?: string | null;
  /** Injected for tests; picks among equally good items of one concept. */
  random?: () => number;
}

/**
 * Next question for a quiz session, or null when there is nothing left to ask.
 *
 * Never repeats an item within the session, and prefers items outside the last RECENT_WINDOW
 * attempts (falls back to them once the bank is exhausted). Adaptive sessions pick the concept:
 *   1. asked the fewest times this session (spread a 5-question placement over 5 concepts),
 *   2. highest expected information gain about mastery (the same measure the tutor's probes use),
 *   3. ready to learn (in the zone of proximal development) before other concepts,
 *   4. more foundational first (topological order).
 */
export function selectNextItem(args: SelectArgs): QuizItemPublic | null {
  const { graph, state, recentAttempts, sessionId } = args;
  const random = args.random ?? Math.random;
  const inSession = new Set(recentAttempts.filter((a) => a.sessionId === sessionId).map((a) => a.itemId));
  const recent = new Set(recentAttempts.slice(0, RECENT_WINDOW).map((a) => a.itemId));

  const usable = args.items.filter(
    (item) => graph.has(item.conceptId) && !inSession.has(item.id) && (!args.focusConceptId || item.conceptId === args.focusConceptId)
  );
  if (usable.length === 0) return null;
  const fresh = usable.filter((item) => !recent.has(item.id));
  const pool = fresh.length > 0 ? fresh : usable;

  const askedThisSession = new Map<string, number>();
  for (const attempt of recentAttempts) {
    if (attempt.sessionId === sessionId) askedThisSession.set(attempt.conceptId, (askedThisSession.get(attempt.conceptId) ?? 0) + 1);
  }

  const conceptIds = [...new Set(pool.map((item) => item.conceptId))];
  const scored = conceptIds.map((id) => ({
    id,
    asked: askedThisSession.get(id) ?? 0,
    // Rounded so float noise doesn't override the ready-to-learn and topological tie-breaks.
    gain: Math.round(expectedInformationGain(getConceptState(state, id).mastery, graph.bktFor(id)) * 1e6) / 1e6,
    ready: isInZpd(state, graph, id) ? 1 : 0,
    topo: graph.topoIndex(id),
  }));
  scored.sort((a, b) => a.asked - b.asked || b.gain - a.gain || b.ready - a.ready || a.topo - b.topo);
  const conceptId = scored[0].id;

  // Within the concept: never-attempted items first, then the least recently attempted.
  const lastSeen = new Map<string, number>();
  recentAttempts.forEach((attempt, index) => {
    if (!lastSeen.has(attempt.itemId)) lastSeen.set(attempt.itemId, index);
  });
  const candidates = pool.filter((item) => item.conceptId === conceptId);
  const staleness = (item: QuizItemPublic) => lastSeen.get(item.id) ?? Number.POSITIVE_INFINITY;
  const best = Math.max(...candidates.map(staleness));
  const tied = candidates.filter((item) => staleness(item) === best);
  return tied[Math.min(tied.length - 1, Math.floor(random() * tied.length))];
}
