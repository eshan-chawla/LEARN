/**
 * Single-turn ablation runner (A0–A3).
 *   npx tsx --env-file=.env.local eval/run-single-turn.ts --config A1 [--limit 10]
 *        [--model gemini-2.5-flash-lite] [--judge-model gemini-3.5-flash-lite] [--bench single_turn_synth.jsonl]
 *        [--items st-s-050,st-s-051]
 * Reads data/benchmark/single_turn.jsonl (or --bench), writes results/single_turn/<runId>.jsonl + .summary.json.
 * Requires EVAL_CLASS_ID (the class holding the uploaded lecture PDFs) unless --config A0.
 * Each row records token usage per stage (`tokens`), the excerpt text the tutor saw (`excerpts`)
 * and the evaluator critic's full verdict, so faithfulness can be re-scored without re-running.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { resolvedModelId } from '@/lib/ask-ai/chat-provider';
import { DEFAULT_ASK_AI_MODEL } from '@/lib/ask-ai/models';
import type { RetrievalHit } from '@/lib/retrieval/types';
import { loadConceptGraph } from '@/lib/tutor/graph-io';
import { createSession, runTutorTurn } from '@/lib/tutor/pipeline';
import { ABLATIONS, createEvalDeps, EVAL_RETRIES, makeComplete, makeModelCritic, modelSlug, requireModel, type AblationId } from '@/eval/configs';
import { appendJsonl, codeVersion, newRunId, readJsonl, repoPath } from '@/eval/io';
import { judgeCorrectness } from '@/eval/judge';
import {
  abstentionCorrect,
  citationPrecision,
  citedIndices,
  outOfRangeCitations,
  recallAtK,
  retrievalFailure,
  summarize,
  type ScoredRow,
  type SingleTurnItem,
} from '@/eval/single-turn-metrics';
import { summarizeUsage, UsageMeter, type UsageByStage } from '@/eval/usage-meter';

/** Two critics, deliberately on different models:
 *  - system critic: the Critic inside the system under test (A3), on the system model. It comes
 *    from createEvalDeps, exactly as in the app; the pipeline only calls it when config.critic.
 *  - evaluator critic: faithfulness measurement for every config, on the *judge* model, so A3
 *    is not graded by the same critic that already revised its answers. */
async function main() {
  const { values } = parseArgs({
    options: {
      config: { type: 'string', default: 'A1' },
      limit: { type: 'string' },
      model: { type: 'string', default: DEFAULT_ASK_AI_MODEL },
      // gemini-2.5-flash until Dec 7, 2026; Google had been serving it with gemini-3.5-flash-lite since Dec 1.
      'judge-model': { type: 'string', default: 'gemini-3.5-flash-lite' },
      // Benchmark file under data/benchmark/ (default: the hand-written single_turn.jsonl).
      bench: { type: 'string', default: 'single_turn.jsonl' },
      // Comma-separated item ids: re-run only these (e.g. items lost to a rate limit), then merge.
      items: { type: 'string' },
    },
  });

  const configId = values.config as AblationId;
  const config = ABLATIONS[configId];
  if (!config) throw new Error(`Unknown --config ${values.config}; use one of ${Object.keys(ABLATIONS).join(', ')}`);
  const model = requireModel(values.model, '--model');
  const judgeModel = requireModel(values['judge-model'], '--judge-model');
  const classId = process.env.EVAL_CLASS_ID ?? '';
  if (config.rag !== 'none' && !classId) throw new Error('Set EVAL_CLASS_ID in .env.local (class with the lecture PDFs).');

  const graph = loadConceptGraph(repoPath('data', 'concept_graph', 'dl_course.json'));
  const bench = values.bench!;
  if (!/^[\w.-]+\.jsonl$/.test(bench)) throw new Error(`--bench must be a .jsonl file name in data/benchmark/, got ${bench}`);
  const allItems = readJsonl<SingleTurnItem>(repoPath('data', 'benchmark', bench));
  const only = values.items ? new Set(values.items.split(',').map((id) => id.trim()).filter(Boolean)) : null;
  const selected = only ? allItems.filter((item) => only.has(item.id)) : allItems;
  if (only && selected.length !== only.size) throw new Error(`--items: unknown id(s) ${[...only].filter((id) => !selected.some((item) => item.id === id)).join(', ')}`);
  const items = values.limit ? selected.slice(0, Number(values.limit)) : selected;
  const benchPart = bench === 'single_turn.jsonl' ? '' : `-${bench.replace(/\.jsonl$/, '')}`;
  const runId = newRunId(`${configId}${benchPart}-${modelSlug(model)}`);
  const outPath = repoPath('results', 'single_turn', `${runId}.jsonl`);
  const scored: ScoredRow[] = [];
  const scoredUsage: UsageByStage[] = [];
  const failedUsage: UsageByStage[] = [];
  let infrastructureFailures = 0;
  let warningCount = 0;

  for (const item of items) {
    let hits: RetrievalHit[] = [];
    // One meter per item: system stages (generate, critic) and evaluation stages (judge, evalCritic).
    const meter = new UsageMeter({ retries: EVAL_RETRIES, log: (message) => console.error(`${item.id}: ${message}`) });
    const judge = makeComplete(judgeModel, meter.hooks);
    const evaluatorCritic = makeModelCritic(judgeModel, meter.hooks, 'evalCritic');
    const base = createEvalDeps({ model, classId, hooks: meter.hooks });
    const deps = { ...base, retrieve: async (request: Parameters<typeof base.retrieve>[0]) => (hits = await base.retrieve(request)) };
    const started = performance.now();
    try {
      const result = await runTutorTurn({ classId, graph, session: createSession(graph), studentMessage: item.question }, config, deps);
      const latencyTotalMs = Math.round(performance.now() - started);
      // An outage would otherwise score as a correct refusal (out-of-scope) or a wrong answer.
      const failure = retrievalFailure(result.steps);
      if (failure) {
        infrastructureFailures += 1;
        failedUsage.push(meter.snapshot());
        appendJsonl(outPath, { runId, itemId: item.id, config: configId, model, error: `retrieval failed: ${failure}`, infrastructure: true, tokens: meter.snapshot() });
        console.error(`${item.id}: RETRIEVAL FAILED (excluded) ${failure}`);
        continue;
      }
      warningCount += result.warnings.length;
      const cited = citedIndices(result.reply);
      const verdict =
        item.type === 'in_scope' && item.gold_answer
          ? await judgeCorrectness({ question: item.question, goldAnswer: item.gold_answer, answer: result.reply }, (p) => judge(p, { json: true, stage: 'judge' }))
          : null;
      const evaluation =
        result.excerpts.length > 0
          ? await evaluatorCritic({ question: item.question, answer: result.reply, excerpts: result.excerpts })
          : null;
      const row: ScoredRow = {
        itemType: item.type,
        judge: verdict?.correct ?? null,
        judgeError: verdict !== null && verdict.correct === null,
        citationPrecision: citationPrecision(cited, hits, item.gold_sources),
        recallAt5: recallAtK(hits, item.gold_sources, 5),
        abstentionCorrect: abstentionCorrect(item.type, result.reply),
        faithfulness: evaluation?.supportedFraction ?? null,
        latencyTotalMs,
      };
      scored.push(row);
      const tokens = meter.snapshot();
      scoredUsage.push(tokens);
      appendJsonl(outPath, {
        runId, itemId: item.id, config: configId, model, ...row,
        judgeReason: verdict?.reason ?? null, outOfRangeCitations: outOfRangeCitations(cited, hits),
        memoryChars: result.memoryChars, reply: result.reply, action: result.action,
        retrieved: hits.map((h) => ({ fileName: h.fileName, page: h.pageNumber, score: h.score, conceptIds: h.conceptIds ?? [] })),
        // Same order as `retrieved`; index is the [n] the reply cites.
        excerpts: result.excerpts.map((e) => ({ index: e.index, page: e.pageNumber, startSeconds: e.startSeconds, text: e.text })),
        critic: result.critic, evaluatorVerdict: evaluation, latencyMs: result.latencyMs, warnings: result.warnings, tokens,
      });
      console.log(`${item.id}: judge=${row.judge ?? '-'} abst=${row.abstentionCorrect} ${latencyTotalMs}ms`);
    } catch (error) {
      failedUsage.push(meter.snapshot());
      appendJsonl(outPath, { runId, itemId: item.id, config: configId, model, error: error instanceof Error ? error.message : String(error), tokens: meter.snapshot() });
      console.error(`${item.id}: ERROR ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const summary = {
    runId, code: codeVersion(), config: configId, configFlags: config, model, modelId: resolvedModelId(model),
    judgeModel, judgeModelId: resolvedModelId(judgeModel), bench, items: items.length,
    failed: items.length - scored.length, infrastructureFailures, warnings: warningCount,
    // Kept for comparability with result files written before the Critic was wired (those A3 files
    // have criticWired=false and are really A2). From here on both critics always run.
    criticWired: true, evaluatorCriticWired: true,
    ...summarize(scored),
    // Tokens over scored items; calls spent on failed items are reported separately.
    usage: summarizeUsage(scoredUsage),
    ...(failedUsage.length ? { usageFailedItems: summarizeUsage(failedUsage) } : {}),
  };
  writeFileSync(repoPath('results', 'single_turn', `${runId}.summary.json`), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
