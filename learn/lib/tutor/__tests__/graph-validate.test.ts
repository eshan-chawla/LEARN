import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readGraphSpec } from '@/lib/tutor/graph-io';
import { validateGraphSpec, wouldCreateCycle, type GraphIssueCode } from '@/lib/tutor/graph-validate';
import type { ConceptGraphSpec } from '@/lib/tutor/types';
import { MINI_SPEC } from '@/lib/tutor/__tests__/fixtures';

const COURSE_GRAPH = fileURLToPath(new URL('../../../../data/concept_graph/dl_course.json', import.meta.url));

const codes = (issues: Array<{ code: GraphIssueCode }>) => issues.map((issue) => issue.code);
const clone = (): ConceptGraphSpec => structuredClone(MINI_SPEC);

describe('validateGraphSpec', () => {
  it('accepts the test graph without errors', () => {
    expect(validateGraphSpec(MINI_SPEC).errors).toEqual([]);
  });

  it('accepts the committed course graph without errors', () => {
    expect(validateGraphSpec(readGraphSpec(COURSE_GRAPH)).errors).toEqual([]);
  });

  it('rejects input that is not a graph', () => {
    expect(codes(validateGraphSpec(null).errors)).toEqual(['invalid_spec']);
    expect(codes(validateGraphSpec({ concepts: [] }).errors)).toEqual(['invalid_spec']);
  });

  it('collects every problem instead of stopping at the first', () => {
    const spec = clone();
    spec.course = '';
    spec.concepts.push({ id: 'Bad Id', name: '' }, { id: 'derivatives', name: 'Again' });
    spec.edges.push({ from: 'backprop', to: 'derivatives' }, { from: 'nope', to: 'backprop' });

    const errorCodes = codes(validateGraphSpec(spec).errors);
    expect(errorCodes).toEqual(
      expect.arrayContaining([
        'missing_course',
        'invalid_concept_id',
        'empty_concept_name',
        'duplicate_concept_id',
        'unknown_edge_concept',
        'cycle',
      ])
    );
  });

  it('names the concepts on a cycle', () => {
    const spec = clone();
    spec.edges.push({ from: 'vanishing_gradients', to: 'chain_rule' });
    const cycle = validateGraphSpec(spec).errors.find((issue) => issue.code === 'cycle');
    expect(cycle?.message).toContain('chain_rule');
    expect(cycle?.message).toContain('backprop');
    expect(cycle?.message).not.toContain('derivatives');
  });

  it('flags self-loops and duplicate edges', () => {
    const spec = clone();
    spec.edges.push({ from: 'relu' as string, to: 'relu' }, { from: 'derivatives', to: 'chain_rule' });
    spec.concepts.push({ id: 'relu', name: 'ReLU' });
    expect(codes(validateGraphSpec(spec).errors)).toEqual(expect.arrayContaining(['self_loop', 'duplicate_edge']));
  });

  it('enforces the misconception id convention and requires a description and probe', () => {
    const spec = clone();
    spec.concepts[0].misconceptions = [
      { id: 'backprop.M2', description: 'owned by the wrong concept', probe: 'Why?' },
      { id: 'derivatives.M1', description: '', probe: '' },
      { id: 'derivatives.M1', description: 'duplicate', probe: 'Again?' },
    ];
    expect(codes(validateGraphSpec(spec).errors)).toEqual(
      expect.arrayContaining(['invalid_misconception_id', 'empty_misconception_description', 'empty_probe', 'duplicate_misconception_id'])
    );
  });

  it('rejects uninformative or out-of-range BKT parameters', () => {
    const spec = clone();
    spec.defaults.bkt = { ...spec.defaults.bkt, pSlip: 0.6, pGuess: 0.5 };
    spec.concepts[1].bkt = { pInit: 1.5 };
    const errors = validateGraphSpec(spec).errors.filter((issue) => issue.code === 'invalid_bkt');
    expect(errors.length).toBeGreaterThanOrEqual(2);
  });

  it('warns about thin concepts and isolated concepts without blocking', () => {
    const spec = clone();
    spec.concepts.push({ id: 'island', name: 'Island', keywords: ['one'] });
    const { errors, warnings } = validateGraphSpec(spec);
    expect(errors).toEqual([]);
    const islandWarnings = warnings.filter((issue) => issue.conceptId === 'island').map((issue) => issue.code);
    expect(islandWarnings).toEqual(expect.arrayContaining(['few_keywords', 'missing_description', 'isolated_concept']));
  });

  it('blocks an empty graph', () => {
    expect(codes(validateGraphSpec({ ...clone(), concepts: [], edges: [] }).errors)).toContain('no_concepts');
  });
});

describe('wouldCreateCycle', () => {
  it('detects edges that close a loop', () => {
    expect(wouldCreateCycle(MINI_SPEC, 'vanishing_gradients', 'derivatives')).toBe(true);
    expect(wouldCreateCycle(MINI_SPEC, 'backprop', 'backprop')).toBe(true);
  });

  it('allows edges that keep the graph acyclic', () => {
    expect(wouldCreateCycle(MINI_SPEC, 'matrix_multiplication', 'vanishing_gradients')).toBe(false);
    expect(wouldCreateCycle(MINI_SPEC, 'derivatives', 'matrix_multiplication')).toBe(false);
  });
});
