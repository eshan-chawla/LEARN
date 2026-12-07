import { describe, expect, it } from 'vitest';
import { buildConditionedQuery, rerankByConcepts, summarizeStateForPrompt } from '@/lib/tutor/conditioning';
import {
  applyProbeReply,
  buildDiagnoserPrompt,
  diagnoseTurn,
  isDeclaredNonAnswer,
  NON_ANSWER_CONFIDENCE,
  parseDiagnosis,
  type DiagnosisResult,
} from '@/lib/tutor/diagnoser';
import { applyTurn, createInitialState } from '@/lib/tutor/learner-state';
import { miniGraph } from '@/lib/tutor/__tests__/fixtures';

describe('state-conditioned retrieval', () => {
  it('expands the query with the probed prerequisite and boosts its chunks', () => {
    const graph = miniGraph();
    const result = buildConditionedQuery('why does my backprop derivation fail?', graph, createInitialState(graph), {
      type: 'probe_prerequisite',
      conceptId: 'backprop',
      prerequisiteId: 'chain_rule',
      infoGain: 0.1,
    });
    expect(result.query).toContain('Chain rule');
    expect(result.boostConceptIds).toEqual(['chain_rule', 'backprop']);
  });

  it('adds active misconception descriptions to the query', () => {
    const graph = miniGraph();
    const state = applyTurn(createInitialState(graph), graph, [
      { conceptId: 'backprop', correct: false, misconceptionId: 'backprop.M1', confidence: 0.9 },
    ]);
    const result = buildConditionedQuery('explain backprop', graph, state, {
      type: 'remediate_misconception',
      conceptId: 'backprop',
      misconceptionId: 'backprop.M1',
    });
    expect(result.query).toContain('gradients flow forward');
  });

  it('reranks by concept overlap and keeps order on ties', () => {
    const hits = [
      { id: 'a', score: 0.5, conceptIds: ['derivatives'] },
      { id: 'b', score: 0.45, conceptIds: ['chain_rule'] },
      { id: 'c', score: 0.45, conceptIds: [] },
      { id: 'd', score: 0.45 },
    ];
    const ranked = rerankByConcepts(hits, ['chain_rule'], 0.1).map((h) => h.id);
    expect(ranked).toEqual(['b', 'a', 'c', 'd']);
  });

  it('summarizes only the relevant slice of the state', () => {
    const graph = miniGraph();
    const state = applyTurn(createInitialState(graph), graph, [
      { conceptId: 'backprop', correct: false, misconceptionId: 'backprop.M1', confidence: 0.9 },
    ]);
    const summary = summarizeStateForPrompt(state, graph, 'chain_rule');
    expect(summary).toContain('[chain_rule]');
    expect(summary).toContain('[derivatives]');
    expect(summary).toContain('believes "gradients flow forward');
    expect(summary).not.toContain('[vanishing_gradients]');
  });
});

describe('diagnoser parsing', () => {
  it('parses fenced JSON and drops unknown ids with warnings', () => {
    const graph = miniGraph();
    const raw = [
      '```json',
      JSON.stringify({
        target_concept_id: 'backprop',
        turn_kind: 'attempt',
        struggling: false,
        observations: [
          { concept_id: 'backprop', correct: false, misconception_id: 'backprop.M1', confidence: 1.4 },
          { concept_id: 'made_up', correct: true, misconception_id: null, confidence: 0.9 },
          { concept_id: 'chain_rule', correct: null, misconception_id: 'fake.M9', confidence: 0.5 },
        ],
      }),
      '```',
    ].join('\n');

    const result = parseDiagnosis(raw, graph);
    expect(result.targetConceptId).toBe('backprop');
    expect(result.struggling).toBe(true); // wrong answer on the target implies struggling
    expect(result.observations).toHaveLength(2);
    expect(result.observations[0]).toMatchObject({ misconceptionId: 'backprop.M1', confidence: 1 });
    expect(result.observations[1]).toMatchObject({ conceptId: 'chain_rule', misconceptionId: null });
    expect(result.warnings).toHaveLength(2);
  });

  it('links an attempt to a pending discriminating probe', () => {
    const graph = miniGraph();
    const raw = JSON.stringify({
      target_concept_id: 'backprop',
      turn_kind: 'attempt',
      struggling: false,
      observations: [{ concept_id: 'backprop', correct: true, misconception_id: null, confidence: 0.9 }],
    });
    const result = parseDiagnosis(raw, graph, { conceptId: 'backprop', misconceptionId: 'backprop.M1' });
    expect(result.observations[0].probeOfMisconceptionId).toBe('backprop.M1');
  });

  it('fails closed on unparseable output', async () => {
    const graph = miniGraph();
    const result = await diagnoseTurn(
      graph,
      { previousTutorMessage: null, pendingProbe: null, studentMessage: 'hi' },
      async () => 'not json at all'
    );
    expect(result.observations).toEqual([]);
    expect(result.warnings[0]).toMatch(/could not be parsed/);
  });

  it('includes the concept and misconception catalog in the prompt', () => {
    const prompt = buildDiagnoserPrompt(miniGraph(), {
      previousTutorMessage: 'Which way do gradients flow?',
      pendingProbe: { conceptId: 'backprop', misconceptionId: 'backprop.M1' },
      studentMessage: 'forward',
    });
    expect(prompt).toContain('backprop.M1: gradients flow forward');
    expect(prompt).toContain('designed to detect misconception backprop.M1');
  });
});

describe('replies to a prerequisite probe', () => {
  const probe = { conceptId: 'chain_rule', misconceptionId: null, kind: 'probe_prerequisite' as const, targetConceptId: 'backprop' };
  const dontKnow = "Honestly I'm not sure. I never really understood Chain rule, so I'd just be guessing.";
  /** What the diagnoser LLM returned for such replies in the Dec 3 run: target moved, no observation. */
  const llm = (patch: Partial<DiagnosisResult> = {}): DiagnosisResult => ({
    targetConceptId: 'chain_rule', turnKind: 'other', struggling: false, observations: [], warnings: [], ...patch,
  });

  it('recognizes declared non-answers but not hedged attempts', () => {
    expect(isDeclaredNonAnswer(dontKnow)).toBe(true);
    expect(isDeclaredNonAnswer("I don't know what a Jacobian is")).toBe(true);
    expect(isDeclaredNonAnswer('No idea, sorry.')).toBe(true);
    expect(isDeclaredNonAnswer('um, I think you multiply the derivatives? not sure')).toBe(false);
    expect(isDeclaredNonAnswer("I'm comfortable with Chain rule; we covered it.")).toBe(false);
  });

  it('records "I don\'t know" as a wrong answer on the probed concept and restores the target', () => {
    const result = applyProbeReply(llm(), { pendingProbe: probe, studentMessage: dontKnow });
    expect(result.observations).toEqual([
      { conceptId: 'chain_rule', correct: false, misconceptionId: null, probeOfMisconceptionId: null, confidence: NON_ANSWER_CONFIDENCE },
    ]);
    expect(result).toMatchObject({ targetConceptId: 'backprop', turnKind: 'attempt', struggling: true });
  });

  it('turns an ungraded mention of the probed concept into the wrong answer, keeping its misconception', () => {
    const result = applyProbeReply(
      llm({ observations: [{ conceptId: 'chain_rule', correct: null, misconceptionId: null, confidence: 0.4 }] }),
      { pendingProbe: probe, studentMessage: dontKnow }
    );
    expect(result.observations).toHaveLength(1);
    expect(result.observations[0]).toMatchObject({ conceptId: 'chain_rule', correct: false, confidence: NON_ANSWER_CONFIDENCE });
  });

  it('does not double-count a wrong answer the diagnoser already graded', () => {
    const graded = { conceptId: 'chain_rule', correct: false, misconceptionId: null, confidence: 0.9 };
    const result = applyProbeReply(llm({ observations: [graded] }), { pendingProbe: probe, studentMessage: dontKnow });
    expect(result.observations).toEqual([graded]);
  });

  it('keeps a correct answer and still continues the gap search for the original target', () => {
    const correct = { conceptId: 'chain_rule', correct: true, misconceptionId: null, confidence: 0.9 };
    const result = applyProbeReply(llm({ turnKind: 'attempt', observations: [correct] }), {
      pendingProbe: probe, studentMessage: "I'm comfortable with Chain rule; it multiplies the derivatives along the composition.",
    });
    expect(result.observations).toEqual([correct]);
    expect(result).toMatchObject({ targetConceptId: 'backprop', struggling: true });
  });

  it('leaves the target alone when the student moves to another concept', () => {
    const result = applyProbeReply(llm({ targetConceptId: 'vanishing_gradients', turnKind: 'question' }), {
      pendingProbe: probe, studentMessage: 'Actually, what are vanishing gradients?',
    });
    expect(result).toMatchObject({ targetConceptId: 'vanishing_gradients', turnKind: 'question', struggling: false });
  });

  it('restores the target for a non-answer the diagnoser gave no target', () => {
    const result = applyProbeReply(llm({ targetConceptId: null }), { pendingProbe: probe, studentMessage: dontKnow });
    expect(result).toMatchObject({ targetConceptId: 'backprop', struggling: true });
    expect(result.observations[0]).toMatchObject({ conceptId: 'chain_rule', correct: false });
  });

  it('leaves an off-topic message alone even while a probe is pending', () => {
    const offTopic = llm({ targetConceptId: null, turnKind: 'question' });
    expect(applyProbeReply(offTopic, { pendingProbe: probe, studentMessage: 'When are the project presentations scheduled?' })).toEqual(offTopic);
  });

  it('does nothing for other kinds of check questions or for probes stored before Dec 8', () => {
    const formative = { conceptId: 'chain_rule', misconceptionId: null, kind: 'formative_question' as const };
    expect(applyProbeReply(llm(), { pendingProbe: formative, studentMessage: dontKnow })).toEqual(llm());
    expect(applyProbeReply(llm(), { pendingProbe: { conceptId: 'chain_rule', misconceptionId: null }, studentMessage: dontKnow })).toEqual(llm());
    expect(applyProbeReply(llm(), { pendingProbe: null, studentMessage: dontKnow })).toEqual(llm());
  });
});
