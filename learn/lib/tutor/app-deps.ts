import { callAskAiModel } from '@/lib/ask-ai/chat-provider';
import type { AskAiModel } from '@/lib/ask-ai/models';
import { searchModalRetrieval } from '@/lib/retrieval/modal-client';
import { makeCritic } from '@/lib/tutor/critic';
import type { CritiqueFn } from '@/lib/tutor/critic-types';
import type { TutorDeps } from '@/lib/tutor/pipeline';

/** A deterministic (temperature 0) single-prompt completion bound to one model. */
export function makeComplete(model: AskAiModel) {
  return async (prompt: string, options: { json: boolean } = { json: false }) => {
    const response = await callAskAiModel([{ role: 'user', parts: [{ text: prompt }] }], model, {
      json: options.json,
      temperature: 0,
      // Generous: Gemini 2.5 Flash/Pro thinking tokens may count toward this limit, and a
      // truncated JSON reply loses the closing brace.
      maxOutputTokens: 4096,
    });
    return response.text;
  };
}

/** The grounding & integrity Critic (lib/tutor/critic.ts) on `model`, in JSON mode. */
export function makeModelCritic(model: AskAiModel): CritiqueFn {
  const complete = makeComplete(model);
  return makeCritic((prompt) => complete(prompt, { json: true }));
}

/**
 * Production dependencies for runTutorTurn: shared by /api/tutor and the eval runners so both
 * exercise the same model and retrieval calls. The Critic runs on the system model unless a
 * caller passes its own; the pipeline still only calls it when `config.critic` is true and
 * there are retrieved excerpts to check against.
 */
export function createTutorDeps(opts: { model: AskAiModel; critique?: CritiqueFn }): TutorDeps {
  return {
    complete: makeComplete(opts.model),
    retrieve: async (request) => (await searchModalRetrieval(request)).hits,
    critique: opts.critique ?? makeModelCritic(opts.model),
  };
}
