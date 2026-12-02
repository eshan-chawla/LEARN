import type { MasteryView } from '@/lib/tutor/api';
import type { ConceptGraphSpec, ConceptStatus } from '@/lib/tutor/types';

/**
 * The student's view of the concept graph as a learning path: what needs attention, what to learn
 * next, what is in progress, what is done and what comes later. Pure and computed from the graph
 * plus the mastery view, so the Tutor page and its tests agree.
 *
 *  - attention: a misconception is currently believed active
 *  - next:      ready to learn (every prerequisite mastered) and not mastered yet
 *  - progress:  some evidence ("learning") but a prerequisite is still unmastered
 *  - mastered:  mastered
 *  - later:     no evidence yet and a prerequisite is still unmastered
 */
export type PathGroup = 'attention' | 'next' | 'progress' | 'mastered' | 'later';

export const PATH_GROUPS: PathGroup[] = ['attention', 'next', 'progress', 'mastered', 'later'];

export interface PathEntry {
  id: string;
  name: string;
  status: ConceptStatus;
  mastery: number;
  ready: boolean;
  /** Longest prerequisite chain below this concept (0 = foundation); used for ordering. */
  depth: number;
  questionCount: number;
}

export interface LearningPath {
  groups: Record<PathGroup, PathEntry[]>;
  mastered: number;
  total: number;
  /** The concept a "Continue learning" button should open, or null when everything is mastered. */
  recommended: string | null;
}

export function prerequisitesOf(spec: ConceptGraphSpec, conceptId: string): string[] {
  return spec.edges.filter((edge) => edge.to === conceptId).map((edge) => edge.from);
}

export function dependentsOf(spec: ConceptGraphSpec, conceptId: string): string[] {
  return spec.edges.filter((edge) => edge.from === conceptId).map((edge) => edge.to);
}

/** Longest path from a foundation to each concept (the graph is a DAG; cycles are cut defensively). */
export function conceptDepths(spec: ConceptGraphSpec): Map<string, number> {
  const depths = new Map<string, number>();
  const visiting = new Set<string>();
  const depth = (id: string): number => {
    const known = depths.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const value = prerequisitesOf(spec, id).reduce((max, from) => Math.max(max, depth(from) + 1), 0);
    visiting.delete(id);
    depths.set(id, value);
    return value;
  };
  spec.concepts.forEach((concept) => depth(concept.id));
  return depths;
}

export function learningPath(spec: ConceptGraphSpec, mastery: MasteryView, questionCounts: Record<string, number> = {}): LearningPath {
  const depths = conceptDepths(spec);
  const order = new Map(spec.concepts.map((concept, index) => [concept.id, index]));
  const isMastered = (id: string) => mastery[id]?.status === 'mastered';
  const groups: Record<PathGroup, PathEntry[]> = { attention: [], next: [], progress: [], mastered: [], later: [] };

  for (const concept of spec.concepts) {
    const view = mastery[concept.id] ?? { mastery: 0, status: 'unknown' as const };
    const ready = !isMastered(concept.id) && prerequisitesOf(spec, concept.id).every(isMastered);
    const entry: PathEntry = {
      id: concept.id,
      name: concept.name || concept.id,
      status: view.status,
      mastery: view.mastery,
      ready,
      depth: depths.get(concept.id) ?? 0,
      questionCount: questionCounts[concept.id] ?? 0,
    };
    const group: PathGroup =
      view.status === 'misconception'
        ? 'attention'
        : view.status === 'mastered'
          ? 'mastered'
          : ready
            ? 'next'
            : view.status === 'learning'
              ? 'progress'
              : 'later';
    groups[group].push(entry);
  }

  const byPath = (a: PathEntry, b: PathEntry) => a.depth - b.depth || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
  // Up next: concepts already started first (closest to done), then by path order.
  groups.next.sort((a, b) => Number(b.status === 'learning') - Number(a.status === 'learning') || byPath(a, b));
  groups.attention.sort(byPath);
  groups.progress.sort(byPath);
  groups.mastered.sort(byPath);
  groups.later.sort(byPath);

  return {
    groups,
    mastered: groups.mastered.length,
    total: spec.concepts.length,
    recommended: groups.attention[0]?.id ?? groups.next[0]?.id ?? groups.progress[0]?.id ?? groups.later[0]?.id ?? null,
  };
}
