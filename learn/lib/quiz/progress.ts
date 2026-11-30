import type { ConceptGraph } from '@/lib/tutor/concept-graph';
import { deriveStatus, getConceptState } from '@/lib/tutor/learner-state';
import { isInZpd } from '@/lib/tutor/policy';
import type { LearnerState } from '@/lib/tutor/types';

export interface ProgressDelta {
  /** Concepts that became mastered with this change. */
  newlyMastered: string[];
  /** Concepts that became ready to learn (all prerequisites now mastered), in graph order. */
  newlyReady: string[];
}

/** What changed on the map between two learner states over the same graph. */
export function progressDelta(graph: ConceptGraph, before: LearnerState, after: LearnerState): ProgressDelta {
  const mastered = (state: LearnerState, id: string) => deriveStatus(getConceptState(state, id)) === 'mastered';
  return {
    newlyMastered: graph.conceptIds.filter((id) => mastered(after, id) && !mastered(before, id)),
    newlyReady: graph.conceptIds.filter((id) => isInZpd(after, graph, id) && !isInZpd(before, graph, id)),
  };
}

/** Concepts currently ready to learn, for the mastery map's "Ready to learn" state. */
export function readyToLearn(graph: ConceptGraph, state: LearnerState): string[] {
  return graph.conceptIds.filter((id) => isInZpd(state, graph, id));
}
