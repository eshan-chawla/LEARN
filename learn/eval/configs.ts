import { resolvedModelId } from '@/lib/ask-ai/chat-provider';
import { ASK_AI_MODELS, type AskAiModel } from '@/lib/ask-ai/models';
import { createTutorDeps, makeComplete, makeModelCritic, type ModelCallHooks } from '@/lib/tutor/app-deps';
import type { CritiqueFn } from '@/lib/tutor/critic-types';
import type { TutorConfig, TutorDeps } from '@/lib/tutor/pipeline';

/** Single-turn ablation ladder (A4 = + structured state is evaluated on trajectories). */
export const ABLATIONS = {
  A0: { rag: 'none', critic: false, memory: 'none' },
  A1: { rag: 'dense', critic: false, memory: 'none' },
  A2: { rag: 'hybrid', critic: false, memory: 'none' },
  A3: { rag: 'hybrid', critic: true, memory: 'none' },
} satisfies Record<string, TutorConfig>;

export type AblationId = keyof typeof ABLATIONS;

/** Extra attempts the eval runners give a model call after a rate limit, outage or timeout. */
export const EVAL_RETRIES = 3;

/**
 * Real dependencies for headless runs. Same factory as the app route (lib/tutor/app-deps.ts), so
 * the Critic defaults to the system model; pass `critique` only to override it. `hooks` meters
 * tokens and retries transient failures (the app passes none).
 */
export function createEvalDeps(opts: { model: AskAiModel; classId: string; critique?: CritiqueFn; hooks?: ModelCallHooks }): TutorDeps {
  return createTutorDeps({ model: opts.model, critique: opts.critique, hooks: opts.hooks });
}

/**
 * A model flag must name a known model. The app falls back to the default for an unknown id
 * (normalizeAskAiModel); an experiment must not, or a typo silently re-runs the default model.
 */
export function requireModel(value: string | undefined, flag: string): AskAiModel {
  const known = ASK_AI_MODELS.map((model) => model.id);
  if (!known.includes(value as AskAiModel)) throw new Error(`Unknown ${flag} ${value}; use one of ${known.join(', ')}`);
  return value as AskAiModel;
}

/** The model id a run actually requests (GLM_MODEL_ID for the open-weight slot), safe in a file name. */
export function modelSlug(model: AskAiModel): string {
  return resolvedModelId(model).replace(/[^A-Za-z0-9.-]+/g, '-');
}

export { makeComplete, makeModelCritic };
