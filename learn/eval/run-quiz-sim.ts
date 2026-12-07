/**
 * Offline quiz simulation: how fast does the learner model learn what a student knows, and how good
 * is its "ready to learn" recommendation, under different question-selection strategies?
 *
 *   npx tsx eval/run-quiz-sim.ts [--students 500] [--questions 62] [--session 5] [--seed 1] [--run-id quiz-sim-s1]
 *
 * No model calls and no network: it runs the production quiz code (lib/quiz/select.ts,
 * lib/quiz/grade.ts, lib/tutor/learner-state.ts, lib/tutor/policy.ts) against simulated students.
 *
 * Simulated student: a hidden set of known concepts that is closed under prerequisites (a concept
 * is known only if all its prerequisites are). Walking the graph in topological order, a concept
 * whose prerequisites are all known is known with probability a, the student's ability, drawn
 * uniformly from [0.3, 0.95]. Answers follow a 4-option multiple-choice model: a known concept is
 * answered correctly with probability 1 - slip (0.1), an unknown one with probability 0.25
 * (guessing), which deliberately differs from the model's own guess parameter (0.2).
 *
 * Strategies (3 approved items per concept, 31 concepts):
 *   - adaptive:   selectNextItem, exactly as the "Quiz me" button, in sessions of 5 questions
 *   - curriculum: items in topological (course) order
 *   - random:     a uniformly random unanswered item
 *
 * Metrics after k answers, averaged over students (the same students and answer noise for every
 * strategy):
 *   - accuracy: share of the 31 concepts classified correctly as known / not known (mastery >= 0.5)
 *   - brier:    mean squared error of mastery against the hidden truth
 *   - readyPrecision: the concept the app would recommend next (first ready-to-learn concept,
 *     nextZpdConcept) is truly ready for this student: not known, all prerequisites known
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { gradeToObservations } from '@/lib/quiz/grade';
import { selectNextItem, type QuizItemPublic, type RecentAttempt } from '@/lib/quiz/select';
import { ConceptGraph } from '@/lib/tutor/concept-graph';
import { applyTurn, createInitialState } from '@/lib/tutor/learner-state';
import { nextZpdConcept } from '@/lib/tutor/policy';
import type { ConceptGraphSpec, LearnerState } from '@/lib/tutor/types';
import { repoPath } from '@/eval/io';

const ITEMS_PER_CONCEPT = 3;
const SLIP = 0.1;
const GUESS = 0.25;
type Strategy = 'adaptive' | 'curriculum' | 'random';
const STRATEGIES: Strategy[] = ['adaptive', 'curriculum', 'random'];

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

interface Student {
  known: Set<string>;
  /** Pre-drawn uniform numbers per item, so every strategy sees the same answer noise for an item. */
  noise: Map<string, number>;
}

function makeStudent(graph: ConceptGraph, items: QuizItemPublic[], random: () => number): Student {
  const ability = 0.3 + 0.65 * random();
  const known = new Set<string>();
  for (const id of graph.conceptIds) {
    if (graph.prerequisitesOf(id).every((p) => known.has(p)) && random() < ability) known.add(id);
  }
  return { known, noise: new Map(items.map((item) => [item.id, random()])) };
}

function answersCorrectly(student: Student, item: QuizItemPublic): boolean {
  const p = student.known.has(item.conceptId) ? 1 - SLIP : GUESS;
  return student.noise.get(item.id)! < p;
}

function trulyReady(graph: ConceptGraph, student: Student, id: string | null): boolean {
  return id !== null && !student.known.has(id) && graph.prerequisitesOf(id).every((p) => student.known.has(p));
}

function score(graph: ConceptGraph, state: LearnerState, student: Student) {
  let correct = 0;
  let squared = 0;
  for (const id of graph.conceptIds) {
    const mastery = state.concepts[id].mastery;
    const truth = student.known.has(id) ? 1 : 0;
    if ((mastery >= 0.5 ? 1 : 0) === truth) correct += 1;
    squared += (mastery - truth) ** 2;
  }
  const n = graph.conceptIds.length;
  return {
    accuracy: correct / n,
    brier: squared / n,
    readyPrecision: trulyReady(graph, student, nextZpdConcept(state, graph, null)) ? 1 : 0,
  };
}

function pick(strategy: Strategy, graph: ConceptGraph, state: LearnerState, items: QuizItemPublic[], attempts: RecentAttempt[], sessionId: string, random: () => number) {
  const answered = new Set(attempts.map((a) => a.itemId));
  const left = items.filter((item) => !answered.has(item.id));
  if (left.length === 0) return null;
  if (strategy === 'adaptive') {
    return selectNextItem({ graph, state, items, recentAttempts: attempts, sessionId, random });
  }
  if (strategy === 'curriculum') {
    // Course order, one pass over the concepts per round of items.
    const round = Math.min(...left.map((item) => Number(item.id.split('#')[1])));
    return left.filter((item) => Number(item.id.split('#')[1]) === round).sort((a, b) => graph.topoIndex(a.conceptId) - graph.topoIndex(b.conceptId))[0];
  }
  return left[Math.floor(random() * left.length)];
}

function main() {
  const { values } = parseArgs({
    options: {
      students: { type: 'string', default: '500' },
      questions: { type: 'string', default: '62' },
      session: { type: 'string', default: '5' },
      seed: { type: 'string', default: '1' },
      'run-id': { type: 'string', default: 'quiz-sim-s1' },
    },
  });
  const spec = JSON.parse(readFileSync(repoPath('data', 'concept_graph', 'dl_course.json'), 'utf8')) as ConceptGraphSpec;
  const graph = new ConceptGraph(spec);
  const items: QuizItemPublic[] = graph.conceptIds.flatMap((conceptId) =>
    Array.from({ length: ITEMS_PER_CONCEPT }, (_, i) => ({ id: `${conceptId}#${i}`, conceptId, stem: '', options: ['a', 'b', 'c', 'd'] }))
  );
  const nStudents = Number(values.students);
  const maxQuestions = Math.min(Number(values.questions), items.length);
  const sessionLength = Math.max(1, Number(values.session));
  const random = mulberry32(Number(values.seed));
  const students = Array.from({ length: nStudents }, () => makeStudent(graph, items, random));

  // curves[strategy][k] = summed metrics after k answers
  const curves = Object.fromEntries(
    STRATEGIES.map((s) => [s, Array.from({ length: maxQuestions + 1 }, () => ({ accuracy: 0, brier: 0, readyPrecision: 0 }))])
  ) as Record<Strategy, Array<{ accuracy: number; brier: number; readyPrecision: number }>>;

  for (const strategy of STRATEGIES) {
    const pickRandom = mulberry32(Number(values.seed) + 1000);
    for (const student of students) {
      let state = createInitialState(graph);
      const attempts: RecentAttempt[] = []; // newest first, as the API passes them
      for (let k = 0; k <= maxQuestions; k += 1) {
        const metrics = score(graph, state, student);
        curves[strategy][k].accuracy += metrics.accuracy;
        curves[strategy][k].brier += metrics.brier;
        curves[strategy][k].readyPrecision += metrics.readyPrecision;
        if (k === maxQuestions) break;
        const sessionId = `s${Math.floor(k / sessionLength)}`;
        const item = pick(strategy, graph, state, items, attempts, sessionId, pickRandom);
        if (!item) break;
        const correct = answersCorrectly(student, item);
        const observations = gradeToObservations(
          { conceptId: item.conceptId, correct, correctIndex: 0, explanation: '', sources: [], chosenMisconceptionId: null, testedMisconceptionIds: [], optionFeedback: [] },
          graph,
          state
        );
        state = applyTurn(state, graph, observations);
        attempts.unshift({ itemId: item.id, conceptId: item.conceptId, sessionId });
      }
    }
  }

  const round = (x: number) => Math.round(x * 1000) / 1000;
  const mean = Object.fromEntries(
    STRATEGIES.map((s) => [
      s,
      curves[s].map((m, k) => ({ k, accuracy: round(m.accuracy / nStudents), brier: round(m.brier / nStudents), readyPrecision: round(m.readyPrecision / nStudents) })),
    ])
  ) as Record<Strategy, Array<{ k: number; accuracy: number; brier: number; readyPrecision: number }>>;

  const checkpoints = [0, 5, 10, 15, 20, 31, 45, 62].filter((k) => k <= maxQuestions);
  const knownShare = students.reduce((sum, s) => sum + s.known.size, 0) / (nStudents * graph.conceptIds.length);
  const summary = {
    runId: values['run-id'],
    students: nStudents,
    concepts: graph.conceptIds.length,
    itemsPerConcept: ITEMS_PER_CONCEPT,
    sessionLength,
    answerModel: { slip: SLIP, guess: GUESS },
    meanKnownShare: round(knownShare),
    checkpoints: Object.fromEntries(STRATEGIES.map((s) => [s, checkpoints.map((k) => mean[s][k])])),
  };
  const outDir = repoPath('results', 'quiz_sim');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}/${values['run-id']}.summary.json`, `${JSON.stringify(summary, null, 2)}\n`);
  const csv = ['strategy,k,accuracy,brier,ready_precision', ...STRATEGIES.flatMap((s) => mean[s].map((m) => `${s},${m.k},${m.accuracy},${m.brier},${m.readyPrecision}`))];
  writeFileSync(`${outDir}/${values['run-id']}.curves.csv`, `${csv.join('\n')}\n`);
  console.log(JSON.stringify(summary, null, 2));
}

main();
