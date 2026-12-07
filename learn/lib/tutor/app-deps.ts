import { AskAiHttpError, callAskAiModel, type AskAiUsage } from '@/lib/ask-ai/chat-provider';
import type { AskAiModel } from '@/lib/ask-ai/models';
import { searchModalRetrieval } from '@/lib/retrieval/modal-client';
import { makeCritic } from '@/lib/tutor/critic';
import type { CritiqueFn } from '@/lib/tutor/critic-types';
import type { CompleteOptions, TutorDeps } from '@/lib/tutor/pipeline';

/**
 * Optional instrumentation for model calls. The app passes none; the eval runners use it to meter
 * tokens per pipeline stage and to ride out rate limits during long runs.
 */
export interface ModelCallHooks {
  /** After each successful call: the stage that made it, the provider's usage block and the model it reports serving. */
  onUsage?: (stage: string, usage: AskAiUsage | undefined, servedModel?: string) => void;
  /** Before each retry. */
  onRetry?: (stage: string, attempt: number, error: unknown) => void;
  /** Extra attempts after a rate limit (429), server error (5xx), timeout or network failure. Default 0. */
  retries?: number;
  /** First backoff in ms, doubled on each further attempt. Default 2000. */
  retryBaseMs?: number;
}

/** Rate limits, provider outages, timeouts and dropped connections; not bad requests or auth errors. */
export function isTransientModelError(error: unknown): boolean {
  if (error instanceof AskAiHttpError) return error.status === 429 || error.status >= 500;
  const name = (error as { name?: unknown } | null)?.name;
  if (name === 'TimeoutError' || name === 'AbortError') return true;
  const message = error instanceof Error ? error.message : '';
  return /fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i.test(message);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A deterministic (temperature 0) single-prompt completion bound to one model. */
export function makeComplete(model: AskAiModel, hooks: ModelCallHooks = {}) {
  return async (prompt: string, options: CompleteOptions = { json: false }) => {
    const stage = options.stage ?? 'other';
    const retries = hooks.retries ?? 0;
    for (let attempt = 0; ; attempt += 1) {
      try {
        const response = await callAskAiModel([{ role: 'user', parts: [{ text: prompt }] }], model, {
          json: options.json,
          temperature: 0,
          // Generous: Gemini 2.5 Flash/Pro thinking tokens may count toward this limit, and a
          // truncated JSON reply loses the closing brace.
          maxOutputTokens: 4096,
        });
        hooks.onUsage?.(stage, response.usage, response.servedModel);
        return response.text;
      } catch (error) {
        if (attempt >= retries || !isTransientModelError(error)) throw error;
        hooks.onRetry?.(stage, attempt + 1, error);
        await sleep((hooks.retryBaseMs ?? 2000) * 2 ** attempt);
      }
    }
  };
}

/** The grounding & integrity Critic (lib/tutor/critic.ts) on `model`, in JSON mode. */
export function makeModelCritic(model: AskAiModel, hooks: ModelCallHooks = {}, stage = 'critic'): CritiqueFn {
  const complete = makeComplete(model, hooks);
  return makeCritic((prompt) => complete(prompt, { json: true, stage }));
}

/**
 * Production dependencies for runTutorTurn: shared by /api/tutor and the eval runners so both
 * exercise the same model and retrieval calls. The Critic runs on the system model unless a
 * caller passes its own; the pipeline still only calls it when `config.critic` is true and
 * there are retrieved excerpts to check against.
 */
export function createTutorDeps(opts: { model: AskAiModel; critique?: CritiqueFn; hooks?: ModelCallHooks }): TutorDeps {
  return {
    complete: makeComplete(opts.model, opts.hooks),
    retrieve: async (request) => (await searchModalRetrieval(request)).hits,
    critique: opts.critique ?? makeModelCritic(opts.model, opts.hooks),
  };
}
