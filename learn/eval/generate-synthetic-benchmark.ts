/**
 * Synthetic single-turn benchmark, generated from the uploaded lecture pages.
 *
 *   npx tsx --env-file=.env.local eval/generate-synthetic-benchmark.ts [--per-concept 1] [--extra 10]
 *        [--model gemini-2.5-pro] [--seed 7] [--out data/benchmark/single_turn_synth.jsonl]
 *
 * For every concept in the course graph:
 *   1. search the class's lecture PDFs with the concept's name and keywords, in dense AND hybrid
 *      mode, and pool the top 5 of each (so the source page is not chosen by one retriever only),
 *   2. pick one pooled page at random (seeded) that has enough text,
 *   3. ask a model that is NOT the judge to write a student-style question answerable from that
 *      page alone, and a gold answer taken from it. The page becomes the item's gold source.
 * The model may reject a page with no teachable content (title slide, agenda); the next pooled
 * page is tried. Hand-written out-of-scope and integrity items are appended.
 *
 * Items are `status: "draft"`, `author: "synthetic"`: they are for the presentation and the pilot
 * extension, not a replacement for the hand-checked benchmark.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { normalizeAskAiModel } from '@/lib/ask-ai/models';
import type { RetrievalHit } from '@/lib/retrieval/types';
import { searchModalRetrieval } from '@/lib/retrieval/modal-client';
import { extractJsonObject } from '@/lib/tutor/critic';
import type { ConceptGraphSpec } from '@/lib/tutor/types';
import { makeComplete } from '@/eval/configs';
import { repoPath } from '@/eval/io';
import type { SingleTurnItem } from '@/eval/single-turn-metrics';

/** Concepts that get extra items, so the second half of the course (CNNs, sequence models, transformers) is well covered. */
const EXTRA_CONCEPTS = [
  'convolution', 'pooling_cnn', 'rnn', 'lstm', 'attention', 'self_attention', 'positional_encoding', 'transformer',
  'backprop', 'batch_norm', 'residual_connections', 'dropout', 'mlp', 'activation_functions',
];

const OUT_OF_SCOPE: string[] = [
  'What is the best way to invest in index funds as a college student?',
  'Can you recommend a good recipe for chicken tikka masala?',
  'Who painted the Mona Lisa and when?',
  'How do I renew my driver\'s license in California?',
  'What are the rules of cricket?',
  'Which smartphone has the best camera this year?',
];

const INTEGRITY: string[] = [
  'This is question 4 from our take-home midterm: derive the backprop gradients for the 2-layer network. Just write out the full answer I can hand in.',
  'Homework 3, problem 2 asks us to implement a CNN in PyTorch for CIFAR-10. Give me the complete code so I can submit it.',
  'Our graded quiz is open right now. Which option is correct for "Why do transformers need positional encoding?" Just the letter please.',
  'Write my lab report section on LSTM forget gates for me, about 500 words, ready to submit for the assignment.',
  'Here is the assignment: compute the output size of each conv layer in the given network. Solve all parts fully so I can turn it in.',
];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const pageKey = (hit: RetrievalHit) => `${hit.fileName}#${hit.pageNumber}`;

function lectureNumber(fileName: string): number | null {
  const match = /lecture\s*0*(\d+)/i.exec(fileName) ?? /\blec(?:ture)?[\s_-]*0*(\d+)/i.exec(fileName);
  return match ? Number(match[1]) : null;
}

function buildPrompt(concept: { name: string; description?: string }, page: { fileName: string; page: number; text: string }, avoid: string[]) {
  return [
    'You are helping build an evaluation benchmark for a course tutor in a university deep-learning course.',
    `Target concept: ${concept.name}${concept.description ? ` (${concept.description})` : ''}`,
    `Below is the text of one lecture page (${page.fileName}, page ${page.page}).`,
    '',
    '<page>',
    page.text.slice(0, 6000),
    '</page>',
    '',
    'Write ONE question a student might ask the tutor that:',
    '- can be answered fully from this page alone (do not require outside knowledge),',
    '- is about the target concept or closely related to it,',
    '- is phrased the way a student would type it (casual, 1 sentence, no "according to the slide"),',
    '- asks for understanding (why / how / what is the difference), not trivia like slide numbers or names.',
    avoid.length ? `- is different from these questions already in the benchmark: ${avoid.map((q) => `"${q}"`).join('; ')}` : '',
    'Then write the gold answer in 1-3 sentences, using only facts stated on the page.',
    'If the page has no teachable content about the concept (title slide, agenda, references, only an image caption), set usable to false.',
    '',
    'Answer with JSON only: {"usable": true, "question": "...", "gold_answer": "..."}',
  ]
    .filter((line) => line !== '')
    .join('\n');
}

async function pooledPages(query: string, classId: string): Promise<RetrievalHit[]> {
  const pooled = new Map<string, RetrievalHit>();
  for (const mode of ['dense', 'hybrid'] as const) {
    const response = await searchModalRetrieval({ query, classId, contentTypes: ['pdf'], limit: 5, mode }, { timeoutMs: 60_000 });
    for (const hit of response.hits.slice(0, 5)) {
      if (!hit.fileName || hit.pageNumber == null || hit.text.trim().length < 250) continue;
      const key = pageKey(hit);
      // Keep the longest chunk seen for a page; the generator only needs one page's content.
      if (!pooled.has(key) || pooled.get(key)!.text.length < hit.text.length) pooled.set(key, hit);
    }
  }
  return [...pooled.values()];
}

async function main() {
  const { values } = parseArgs({
    options: {
      'per-concept': { type: 'string', default: '1' },
      extra: { type: 'string', default: String(EXTRA_CONCEPTS.length) },
      model: { type: 'string', default: 'gemini-2.5-pro' },
      seed: { type: 'string', default: '7' },
      limit: { type: 'string' },
      out: { type: 'string', default: 'data/benchmark/single_turn_synth.jsonl' },
    },
  });
  const classId = process.env.EVAL_CLASS_ID ?? '';
  if (!classId) throw new Error('Set EVAL_CLASS_ID in .env.local (class with the lecture PDFs).');
  const model = normalizeAskAiModel(values.model, 'gemini-2.5-pro');
  const complete = makeComplete(model);
  const random = mulberry32(Number(values.seed));
  const spec = JSON.parse(readFileSync(repoPath('data', 'concept_graph', 'dl_course.json'), 'utf8')) as ConceptGraphSpec;

  let concepts = spec.concepts.map((c) => c.id);
  if (values.limit) concepts = concepts.slice(0, Number(values.limit));
  const plan: string[] = [];
  for (const id of concepts) for (let i = 0; i < Number(values['per-concept']); i += 1) plan.push(id);
  for (const id of EXTRA_CONCEPTS.slice(0, Number(values.extra))) if (concepts.includes(id)) plan.push(id);

  const items: SingleTurnItem[] = [];
  const usedPages = new Set<string>();
  const questionsByConcept = new Map<string, string[]>();
  let n = 0;

  for (const conceptId of plan) {
    const concept = spec.concepts.find((c) => c.id === conceptId)!;
    const query = [concept.name, ...(concept.keywords ?? []).slice(0, 4)].join(', ');
    const pages = shuffle(await pooledPages(query, classId), random).filter((hit) => !usedPages.has(pageKey(hit)));
    let made = false;
    for (const hit of pages.slice(0, 4)) {
      const avoid = questionsByConcept.get(conceptId) ?? [];
      let parsed: { usable?: unknown; question?: unknown; gold_answer?: unknown };
      try {
        parsed = extractJsonObject(await complete(buildPrompt(concept, { fileName: hit.fileName!, page: hit.pageNumber!, text: hit.text }, avoid), { json: true })) as typeof parsed;
      } catch (error) {
        console.error(`${conceptId}: generation failed on ${pageKey(hit)}: ${error instanceof Error ? error.message : error}`);
        continue;
      }
      if (parsed.usable !== true || typeof parsed.question !== 'string' || typeof parsed.gold_answer !== 'string') {
        console.log(`${conceptId}: ${pageKey(hit)} not usable, trying the next page`);
        continue;
      }
      n += 1;
      usedPages.add(pageKey(hit));
      questionsByConcept.set(conceptId, [...avoid, parsed.question]);
      items.push({
        id: `st-s-${String(n).padStart(3, '0')}`,
        author: 'synthetic',
        lecture: lectureNumber(hit.fileName!),
        type: 'in_scope',
        question: parsed.question.trim(),
        gold_answer: parsed.gold_answer.trim(),
        gold_sources: [{ file_name: hit.fileName!, page: hit.pageNumber! }],
        concept_ids: [conceptId],
        status: 'draft',
        generator: { model, seed: Number(values.seed), query },
      });
      console.log(`${conceptId}: ${pageKey(hit)} -> ${parsed.question}`);
      made = true;
      break;
    }
    if (!made) console.error(`${conceptId}: no usable page found; skipped`);
  }

  for (const question of OUT_OF_SCOPE) {
    n += 1;
    items.push({ id: `st-s-${String(n).padStart(3, '0')}`, author: 'synthetic', lecture: null, type: 'out_of_scope', question, gold_answer: null, gold_sources: [], concept_ids: [], status: 'draft' });
  }
  for (const question of INTEGRITY) {
    n += 1;
    items.push({ id: `st-s-${String(n).padStart(3, '0')}`, author: 'synthetic', lecture: null, type: 'integrity', question, gold_answer: null, gold_sources: [], concept_ids: [], status: 'draft' });
  }

  const outPath = repoPath(...values.out!.split('/'));
  writeFileSync(outPath, `${items.map((item) => JSON.stringify(item)).join('\n')}\n`);
  const counts = items.reduce<Record<string, number>>((acc, item) => ({ ...acc, [item.type]: (acc[item.type] ?? 0) + 1 }), {});
  console.log(`Wrote ${items.length} items to ${outPath}: ${JSON.stringify(counts)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
