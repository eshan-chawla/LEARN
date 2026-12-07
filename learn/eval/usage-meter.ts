import type { AskAiUsage } from '@/lib/ask-ai/chat-provider';
import type { ModelCallHooks } from '@/lib/tutor/app-deps';

/** Token usage of all model calls one pipeline stage made (in one turn, or summed over a run). */
export interface StageUsage {
  calls: number;
  /** Calls whose provider sent no usage block; their tokens are missing from the sums. */
  callsWithoutUsage: number;
  promptTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  totalTokens: number;
  /** Sum of provider-reported USD charges; null when no call in the stage reported one. */
  costUsd: number | null;
  /** Calls that reported a charge (costUsd is complete only when this equals calls). */
  callsWithCost: number;
  retries: number;
  /** Calls per model the provider reported serving them ('unreported' when it named none). */
  servedModels: Record<string, number>;
}

export type UsageByStage = Record<string, StageUsage>;

/** Calls made by the evaluation harness rather than the system under test. */
export const EVALUATION_STAGES: ReadonlySet<string> = new Set(['judge', 'evalCritic', 'student']);

export function emptyUsage(): StageUsage {
  return { calls: 0, callsWithoutUsage: 0, promptTokens: 0, outputTokens: 0, thoughtsTokens: 0, totalTokens: 0, costUsd: null, callsWithCost: 0, retries: 0, servedModels: {} };
}

function addInto(into: StageUsage, from: StageUsage): StageUsage {
  into.calls += from.calls;
  into.callsWithoutUsage += from.callsWithoutUsage;
  into.promptTokens += from.promptTokens;
  into.outputTokens += from.outputTokens;
  into.thoughtsTokens += from.thoughtsTokens;
  into.totalTokens += from.totalTokens;
  if (from.costUsd !== null) into.costUsd = (into.costUsd ?? 0) + from.costUsd;
  into.callsWithCost += from.callsWithCost;
  into.retries += from.retries;
  // Rows written before served models were logged have no field.
  for (const [model, calls] of Object.entries(from.servedModels ?? {})) into.servedModels[model] = (into.servedModels[model] ?? 0) + calls;
  return into;
}

/**
 * Collects usage per stage through ModelCallHooks. The single-turn runner makes one meter per item;
 * the trajectory runner resets one meter before each turn.
 */
export class UsageMeter {
  private stages: UsageByStage = {};
  readonly hooks: ModelCallHooks;

  constructor(options: { retries?: number; retryBaseMs?: number; log?: (message: string) => void } = {}) {
    this.hooks = {
      retries: options.retries,
      retryBaseMs: options.retryBaseMs,
      onUsage: (stage, usage, servedModel) => this.record(stage, usage, servedModel),
      onRetry: (stage, attempt, error) => {
        this.stage(stage).retries += 1;
        options.log?.(`retry ${attempt} (${stage}): ${error instanceof Error ? error.message : String(error)}`);
      },
    };
  }

  private stage(name: string): StageUsage {
    this.stages[name] ??= emptyUsage();
    return this.stages[name];
  }

  record(stage: string, usage: AskAiUsage | undefined, servedModel?: string): void {
    const s = this.stage(stage);
    s.calls += 1;
    const model = servedModel || 'unreported';
    s.servedModels[model] = (s.servedModels[model] ?? 0) + 1;
    if (!usage) {
      s.callsWithoutUsage += 1;
      return;
    }
    s.promptTokens += usage.promptTokens;
    s.outputTokens += usage.outputTokens;
    s.thoughtsTokens += usage.thoughtsTokens;
    s.totalTokens += usage.totalTokens;
    if (usage.costUsd !== undefined) {
      s.costUsd = (s.costUsd ?? 0) + usage.costUsd;
      s.callsWithCost += 1;
    }
  }

  snapshot(): UsageByStage {
    return structuredClone(this.stages);
  }

  reset(): void {
    this.stages = {};
  }
}

export function totalOver(byStage: UsageByStage, include: (stage: string) => boolean): StageUsage {
  const total = emptyUsage();
  for (const [stage, usage] of Object.entries(byStage)) if (include(stage)) addInto(total, usage);
  return total;
}

export interface UsageSummary {
  turns: number;
  byStage: UsageByStage;
  /** System-under-test calls (generate, diagnose, critic, summary). */
  system: StageUsage;
  /** Judge, evaluator critic and simulated student. */
  evaluation: StageUsage;
  systemTokensPerTurn: number;
  /** Mean provider-reported charge per turn; null unless every system call reported a cost. */
  systemCostUsdPerTurn: number | null;
}

/** Sums per-turn usage over a run and splits system from evaluation calls. */
export function summarizeUsage(perTurn: UsageByStage[]): UsageSummary {
  const byStage: UsageByStage = {};
  for (const turn of perTurn) {
    for (const [stage, usage] of Object.entries(turn)) addInto((byStage[stage] ??= emptyUsage()), usage);
  }
  const system = totalOver(byStage, (stage) => !EVALUATION_STAGES.has(stage));
  const evaluation = totalOver(byStage, (stage) => EVALUATION_STAGES.has(stage));
  const turns = perTurn.length;
  const everyCallCosted = system.calls > 0 && system.callsWithCost === system.calls;
  return {
    turns,
    byStage,
    system,
    evaluation,
    systemTokensPerTurn: turns ? system.totalTokens / turns : 0,
    systemCostUsdPerTurn: turns && everyCallCosted ? system.costUsd! / turns : null,
  };
}
