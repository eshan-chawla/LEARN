import { ConceptGraph } from '@/lib/tutor/concept-graph';
import { reconcileState } from '@/lib/tutor/learner-state';
import {
  createSession,
  runTutorTurn,
  type ChatTurn,
  type PendingProbe,
  type TutorConfig,
  type TutorDeps,
  type TutorSession,
  type TutorTurnResult,
} from '@/lib/tutor/pipeline';
import type { ConceptGraphSpec, LearnerState } from '@/lib/tutor/types';

/** Persisted in learner_states.tutor_context. */
export interface TutorContext {
  history: ChatTurn[];
  summary: string | null;
  pendingProbe: PendingProbe | null;
}

export interface StoredLearnerState {
  graphId: string;
  state: LearnerState;
  tutorContext: TutorContext;
  updatedAt: string;
}

export interface TutorEvent {
  userId: string;
  classId: string;
  graphId: string;
  turn: number;
  diagnosis: unknown;
  decision: unknown;
  masteryAfter: Record<string, number>;
  /** Where the evidence came from (learner_events.source, added in 07). Omitted means 'tutor'. */
  source?: 'tutor' | 'quiz';
}

export interface TutorStore {
  loadActiveGraph(classId: string): Promise<{ id: string; spec: ConceptGraphSpec } | null>;
  loadLearnerState(userId: string, classId: string): Promise<StoredLearnerState | null>;
  /** Insert when expectedUpdatedAt is null, otherwise update only if the row is unchanged. */
  saveLearnerState(
    userId: string,
    classId: string,
    row: Omit<StoredLearnerState, 'updatedAt'>,
    expectedUpdatedAt: string | null
  ): Promise<'ok' | 'conflict'>;
  appendEvent(event: TutorEvent): Promise<void>;
}

export type TutorTurnOutcome =
  | { status: 'ok'; result: TutorTurnResult; graph: ConceptGraphSpec }
  | { status: 'no_graph' }
  | { status: 'conflict' };

export const STORED_HISTORY_TURNS = 6;

/** The app always runs the full system: structured state + critic; hybrid once J1 is deployed. */
export function appTutorConfig(env: Record<string, string | undefined> = process.env): TutorConfig {
  return { rag: env.TUTOR_RAG_MODE === 'hybrid' ? 'hybrid' : 'dense', critic: true, memory: 'structured' };
}

function restoreSession(stored: StoredLearnerState | null, graph: ConceptGraph): TutorSession {
  if (!stored) return createSession(graph);
  const context = stored.tutorContext ?? { history: [], summary: null, pendingProbe: null };
  const probe = context.pendingProbe;
  const probeValid =
    probe && graph.has(probe.conceptId) && (!probe.misconceptionId || graph.getMisconception(probe.misconceptionId));
  // Probes stored before Dec 8, 2026 have no kind/targetConceptId; a target no longer in the graph is dropped.
  const pendingProbe = probeValid
    ? { ...probe, targetConceptId: probe.targetConceptId && graph.has(probe.targetConceptId) ? probe.targetConceptId : undefined }
    : null;
  return {
    state: reconcileState(stored.state, graph),
    history: Array.isArray(context.history) ? context.history : [],
    summary: context.summary ?? null,
    pendingProbe,
  };
}

export function masterySnapshot(state: LearnerState): Record<string, number> {
  return Object.fromEntries(Object.entries(state.concepts).map(([id, c]) => [id, Number(c.mastery.toFixed(4))]));
}

/** What a caller of withLearnerState hands back: the new state, what to log, and its own result. */
export interface LearnerStateMutation<T> {
  state: LearnerState;
  /** Omit to keep the stored tutor context (history, summary, pending probe) unchanged. */
  tutorContext?: TutorContext;
  event: { diagnosis: unknown; decision: unknown; source?: TutorEvent['source'] };
  result: T;
}

export interface LearnerStateContext {
  graph: ConceptGraph;
  graphId: string;
  spec: ConceptGraphSpec;
  /** The stored state and tutor context, re-aligned to the active graph (fresh if none). */
  session: TutorSession;
}

export type LearnerStateOutcome<T> =
  | {
      status: 'ok';
      result: T;
      graphId: string;
      spec: ConceptGraphSpec;
      /** The state before the mutation (re-aligned) and after it, e.g. for mastery deltas. */
      before: LearnerState;
      after: LearnerState;
      /** Set when the state was saved but the event log write failed (non-fatal). */
      eventError: string | null;
    }
  | { status: 'no_graph' }
  | { status: 'conflict' };

/**
 * The one place learner state is written: load the active graph and the stored state → let the
 * caller compute the next state → save with optimistic concurrency → append the event. Both the
 * tutor and the quiz go through here, so their evidence accumulates in the same learner model.
 */
export async function withLearnerState<T>(
  store: TutorStore,
  args: { userId: string; classId: string },
  mutate: (context: LearnerStateContext) => Promise<LearnerStateMutation<T>>
): Promise<LearnerStateOutcome<T>> {
  const active = await store.loadActiveGraph(args.classId);
  if (!active) return { status: 'no_graph' };
  const graph = new ConceptGraph(active.spec);

  const stored = await store.loadLearnerState(args.userId, args.classId);
  const session = restoreSession(stored, graph);
  const before = structuredClone(session.state);
  const mutation = await mutate({ graph, graphId: active.id, spec: active.spec, session });

  const saved = await store.saveLearnerState(
    args.userId,
    args.classId,
    {
      graphId: active.id,
      state: mutation.state,
      tutorContext: mutation.tutorContext ?? {
        history: session.history.slice(-STORED_HISTORY_TURNS),
        summary: session.summary,
        pendingProbe: session.pendingProbe,
      },
    },
    stored?.updatedAt ?? null
  );
  if (saved === 'conflict') return { status: 'conflict' };

  let eventError: string | null = null;
  try {
    await store.appendEvent({
      userId: args.userId,
      classId: args.classId,
      graphId: active.id,
      turn: mutation.state.turn,
      diagnosis: mutation.event.diagnosis,
      decision: mutation.event.decision,
      masteryAfter: masterySnapshot(mutation.state),
      ...(mutation.event.source && mutation.event.source !== 'tutor' ? { source: mutation.event.source } : {}),
    });
  } catch (error) {
    // The state is already saved; a missing log row must not turn the reply into an error.
    eventError = error instanceof Error ? error.message : String(error);
  }

  return { status: 'ok', result: mutation.result, graphId: active.id, spec: active.spec, before, after: mutation.state, eventError };
}

/** Load → run one structured tutor turn → save with optimistic concurrency → log the event. */
export async function handleTutorTurn(
  store: TutorStore,
  args: { userId: string; classId: string; message: string },
  deps: TutorDeps,
  config: TutorConfig = appTutorConfig()
): Promise<TutorTurnOutcome> {
  const outcome = await withLearnerState(store, args, async ({ graph, session }) => {
    const result = await runTutorTurn(
      { classId: args.classId, graph, session, studentMessage: args.message },
      config,
      deps
    );
    return {
      state: result.session.state,
      tutorContext: {
        history: result.session.history.slice(-STORED_HISTORY_TURNS),
        summary: result.session.summary,
        pendingProbe: result.session.pendingProbe,
      },
      event: { diagnosis: result.diagnosis, decision: result.decision },
      result,
    };
  });
  if (outcome.status !== 'ok') return outcome;

  if (outcome.eventError) outcome.result.warnings.push(`Event log write failed: ${outcome.eventError}`);
  return { status: 'ok', result: outcome.result, graph: outcome.spec };
}
