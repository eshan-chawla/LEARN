/**
 * Merges trajectory runs made one process per memory condition into one run file.
 *
 *   npx tsx eval/merge-trajectory-runs.ts --out dec08-scripted-s1 \
 *       dec08-scripted-s1-none dec08-scripted-s1-raw dec08-scripted-s1-summary dec08-scripted-s1-structured
 *
 * Writes results/trajectories/<out>.jsonl (the parts' rows, concatenated unchanged) and
 * <out>.summary.json, scored exactly as the runner scores a single run. The parts must agree on
 * every flag but memory, and must not repeat a memory condition.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { readJsonl, repoPath } from '@/eval/io';
import { usageByCondition } from '@/eval/run-trajectories';
import { summarizeRows } from '@/eval/trajectory-metrics';
import type { TrajectoryTurnLog } from '@/eval/trajectory-types';

interface PartSummary {
  runId: string;
  code?: { commit: string; dirty: boolean } | null;
  flags: { memory: string[]; seed: number; [flag: string]: unknown };
  criticWired: boolean;
}

export function mergeFlags(parts: PartSummary[]): PartSummary['flags'] {
  const [first] = parts;
  const shared = (flags: PartSummary['flags']) => JSON.stringify({ ...flags, memory: undefined });
  for (const part of parts.slice(1)) {
    if (shared(part.flags) !== shared(first.flags)) {
      throw new Error(`${part.runId} was run with different flags from ${first.runId}; only --memory may differ.`);
    }
  }
  const memory = parts.flatMap((part) => part.flags.memory);
  const repeated = memory.filter((mode, index) => memory.indexOf(mode) !== index);
  if (repeated.length) throw new Error(`Memory condition ${repeated.join(', ')} appears in more than one part.`);
  return { ...first.flags, memory };
}

function main() {
  const { values, positionals } = parseArgs({ options: { out: { type: 'string' } }, allowPositionals: true });
  if (!values.out || positionals.length < 2) throw new Error('Usage: merge-trajectory-runs.ts --out <runId> <part runId> <part runId> ...');
  const dir = (...name: string[]) => repoPath('results', 'trajectories', ...name);

  const parts = positionals.map((runId) => JSON.parse(readFileSync(dir(`${runId}.summary.json`), 'utf8')) as PartSummary);
  const flags = mergeFlags(parts);
  const rows = positionals.flatMap((runId) => readJsonl<TrajectoryTurnLog>(dir(`${runId}.jsonl`)));

  writeFileSync(dir(`${values.out}.jsonl`), rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
  const summary = {
    runId: values.out,
    note: `Merged from ${positionals.join(', ')}, one process per memory condition.`,
    parts: parts.map((part) => ({ runId: part.runId, code: part.code ?? null })),
    flags,
    criticWired: parts.every((part) => part.criticWired),
    conditions: summarizeRows(rows, flags.seed),
    usageByCondition: usageByCondition(rows),
  };
  writeFileSync(dir(`${values.out}.summary.json`), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`${values.out}: ${rows.length} turns from ${parts.length} runs`);
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('eval/merge-trajectory-runs.ts')) main();
