import { describe, expect, it } from 'vitest';
import {
  addConcept,
  addEdge,
  addMisconception,
  allowedPrerequisites,
  emptySpec,
  parseKeywords,
  prerequisitesOf,
  removeConcept,
  removeMisconception,
  renameConceptId,
  slugifyConceptId,
  updateConcept,
  updateMisconception,
} from '@/lib/graph-authoring/edit';
import { validateGraphSpec } from '@/lib/tutor/graph-validate';
import { MINI_SPEC } from '@/lib/tutor/__tests__/fixtures';

describe('slugifyConceptId', () => {
  it('turns names into valid ids', () => {
    expect(slugifyConceptId('Softmax & Cross-Entropy')).toBe('softmax_cross_entropy');
    expect(slugifyConceptId('  Café Résumé ')).toBe('cafe_resume');
    expect(slugifyConceptId('2D convolution')).toBe('c_2d_convolution');
    expect(slugifyConceptId('!!!')).toBe('c_concept');
  });
});

describe('graph edits', () => {
  it('adds concepts with unique ids and never mutates the input', () => {
    const before = structuredClone(MINI_SPEC);
    const { spec, id } = addConcept(MINI_SPEC, 'Chain rule');
    expect(id).toBe('chain_rule_2');
    expect(spec.concepts.at(-1)).toMatchObject({ id: 'chain_rule_2', name: 'Chain rule' });
    expect(MINI_SPEC).toEqual(before);
  });

  it('removes a concept together with its edges', () => {
    const spec = removeConcept(MINI_SPEC, 'backprop');
    expect(spec.concepts.some((c) => c.id === 'backprop')).toBe(false);
    expect(spec.edges.some((e) => e.from === 'backprop' || e.to === 'backprop')).toBe(false);
    expect(validateGraphSpec(spec).errors).toEqual([]);
  });

  it('renames an id in edges and misconception ids, and refuses invalid or taken ids', () => {
    const renamed = renameConceptId(MINI_SPEC, 'backprop', 'backpropagation')!;
    expect(prerequisitesOf(renamed, 'backpropagation').sort()).toEqual(['chain_rule', 'gradient_descent', 'matrix_multiplication']);
    expect(renamed.edges).toContainEqual({ from: 'backpropagation', to: 'vanishing_gradients' });
    expect(renamed.concepts.find((c) => c.id === 'backpropagation')!.misconceptions![0].id).toBe('backpropagation.M1');
    expect(validateGraphSpec(renamed).errors).toEqual([]);
    expect(renameConceptId(MINI_SPEC, 'backprop', 'Bad Id')).toBeNull();
    expect(renameConceptId(MINI_SPEC, 'backprop', 'chain_rule')).toBeNull();
  });

  it('offers only prerequisites that keep the graph acyclic', () => {
    const allowed = allowedPrerequisites(MINI_SPEC, 'chain_rule');
    expect(allowed).toContain('matrix_multiplication');
    expect(allowed).not.toContain('backprop'); // backprop depends on chain_rule
    expect(allowed).not.toContain('vanishing_gradients');
    expect(allowed).not.toContain('derivatives'); // already a prerequisite
    expect(allowed).not.toContain('chain_rule');
  });

  it('adds edges only when they are new and acyclic', () => {
    expect(addEdge(MINI_SPEC, 'derivatives', 'chain_rule')).toBeNull();
    expect(addEdge(MINI_SPEC, 'vanishing_gradients', 'derivatives')).toBeNull();
    expect(addEdge(MINI_SPEC, 'matrix_multiplication', 'chain_rule')!.edges).toContainEqual({ from: 'matrix_multiplication', to: 'chain_rule' });
  });

  it('numbers misconceptions per concept and edits them in place', () => {
    const first = addMisconception(MINI_SPEC, 'backprop');
    expect(first.id).toBe('backprop.M2');
    const edited = updateMisconception(first.spec, 'backprop', 'backprop.M2', { description: 'd', probe: 'p?' });
    expect(edited.concepts.find((c) => c.id === 'backprop')!.misconceptions!.at(-1)).toEqual({ id: 'backprop.M2', description: 'd', probe: 'p?' });
    const removed = removeMisconception(edited, 'backprop', 'backprop.M1');
    expect(addMisconception(removed, 'backprop').id).toBe('backprop.M1');
    expect(addMisconception(MINI_SPEC, 'nope').id).toBeNull();
  });

  it('updates fields and starts from a valid empty graph shape', () => {
    expect(updateConcept(MINI_SPEC, 'derivatives', { name: 'Calculus' }).concepts[0].name).toBe('Calculus');
    const empty = emptySpec('my-course');
    expect(validateGraphSpec(empty).errors.map((e) => e.code)).toEqual(['no_concepts']);
  });

  it('parses keyword lists', () => {
    expect(parseKeywords('slope, rate of change\nSlope,, derivative ')).toEqual(['slope', 'rate of change', 'derivative']);
  });
});
