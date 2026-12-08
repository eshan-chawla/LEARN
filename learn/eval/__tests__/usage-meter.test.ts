import { afterEach, describe, expect, it } from 'vitest';
import { modelSlug, requireModel } from '@/eval/configs';
import { ASK_AI_PICKER_MODELS } from '@/lib/ask-ai/models';
import { summarizeUsage, UsageMeter } from '@/eval/usage-meter';

const usage = (promptTokens: number, outputTokens: number, thoughtsTokens = 0, costUsd?: number) => ({
  promptTokens, outputTokens, thoughtsTokens, totalTokens: promptTokens + outputTokens + thoughtsTokens, ...(costUsd === undefined ? {} : { costUsd }),
});

describe('UsageMeter', () => {
  it('sums calls per stage, counts calls without usage and retries, and resets', () => {
    const meter = new UsageMeter();
    meter.hooks.onUsage!('generate', usage(1000, 200, 50));
    meter.hooks.onUsage!('generate', usage(500, 100));
    meter.hooks.onUsage!('judge', undefined);
    meter.hooks.onRetry!('judge', 1, new Error('429'));
    const snap = meter.snapshot();
    expect(snap.generate).toMatchObject({ calls: 2, promptTokens: 1500, outputTokens: 300, thoughtsTokens: 50, totalTokens: 1850, costUsd: null, callsWithCost: 0 });
    expect(snap.judge).toMatchObject({ calls: 1, callsWithoutUsage: 1, retries: 1, totalTokens: 0 });
    meter.reset();
    expect(meter.snapshot()).toEqual({});
  });

  it('counts calls per served model, so a rerouted model id shows up', () => {
    const meter = new UsageMeter();
    meter.hooks.onUsage!('judge', usage(10, 1), 'gemini-3.5-flash-lite');
    meter.hooks.onUsage!('judge', usage(10, 1), 'gemini-3.5-flash-lite');
    meter.hooks.onUsage!('generate', usage(10, 1));
    const summary = summarizeUsage([meter.snapshot()]);
    expect(summary.evaluation.servedModels).toEqual({ 'gemini-3.5-flash-lite': 2 });
    expect(summary.system.servedModels).toEqual({ unreported: 1 });
  });

  it('snapshots are copies', () => {
    const meter = new UsageMeter();
    meter.record('generate', usage(1, 1));
    const snap = meter.snapshot();
    meter.record('generate', usage(1, 1));
    expect(snap.generate.calls).toBe(1);
  });
});

describe('summarizeUsage', () => {
  it('splits system stages from evaluation stages and averages per turn', () => {
    const summary = summarizeUsage([
      { generate: { calls: 1, callsWithoutUsage: 0, promptTokens: 1000, outputTokens: 100, thoughtsTokens: 0, totalTokens: 1100, costUsd: null, callsWithCost: 0, retries: 0, servedModels: {} },
        judge: { calls: 1, callsWithoutUsage: 0, promptTokens: 400, outputTokens: 50, thoughtsTokens: 0, totalTokens: 450, costUsd: null, callsWithCost: 0, retries: 0, servedModels: {} } },
      { generate: { calls: 1, callsWithoutUsage: 0, promptTokens: 800, outputTokens: 100, thoughtsTokens: 0, totalTokens: 900, costUsd: null, callsWithCost: 0, retries: 0, servedModels: {} } },
    ]);
    expect(summary.turns).toBe(2);
    expect(summary.system.totalTokens).toBe(2000);
    expect(summary.evaluation.totalTokens).toBe(450);
    expect(summary.systemTokensPerTurn).toBe(1000);
    expect(summary.systemCostUsdPerTurn).toBeNull();
  });

  it('reports a cost per turn only when every system call reported one', () => {
    const costed = new UsageMeter();
    costed.record('generate', usage(100, 10, 0, 0.002));
    costed.record('critic', usage(100, 10, 0, 0.001));
    costed.record('judge', usage(100, 10)); // evaluation calls on Gemini: no provider cost, not required
    expect(summarizeUsage([costed.snapshot()]).systemCostUsdPerTurn).toBeCloseTo(0.003);

    const partial = new UsageMeter();
    partial.record('generate', usage(100, 10, 0, 0.002));
    partial.record('generate', usage(100, 10));
    expect(summarizeUsage([partial.snapshot()]).systemCostUsdPerTurn).toBeNull();
  });
});

describe('requireModel', () => {
  it('accepts known models and rejects unknown ones instead of falling back', () => {
    expect(requireModel('gemini-2.5-pro', '--model')).toBe('gemini-2.5-pro');
    expect(requireModel('glm-flash', '--model')).toBe('glm-flash');
    expect(() => requireModel('glm-4.5-flash', '--model')).toThrow(/Unknown --model glm-4.5-flash/);
    expect(() => requireModel(undefined, '--judge-model')).toThrow(/--judge-model/);
    expect(requireModel('gemini-3.5-flash-lite', '--judge-model')).toBe('gemini-3.5-flash-lite');
  });

  it('keeps the eval-only judge out of the app picker', () => {
    expect(ASK_AI_PICKER_MODELS.map((model) => model.id)).not.toContain('gemini-3.5-flash-lite');
    expect(ASK_AI_PICKER_MODELS.map((model) => model.id)).toContain('gemini-2.5-flash-lite');
  });
});

describe('modelSlug', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  it('names the open-weight slot by its configured model, safe for a file name', () => {
    process.env.GLM_MODEL_ID = 'google/gemma-4-31B-it';
    expect(modelSlug('glm-flash')).toBe('google-gemma-4-31B-it');
    expect(modelSlug('gemini-2.5-flash-lite')).toBe('gemini-2.5-flash-lite');
  });
});
