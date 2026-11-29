import { describe, expect, it } from 'vitest';
import { diffGraphs } from '@/lib/tutor/graph-diff';
import type { ConceptGraphSpec } from '@/lib/tutor/types';
import { MINI_SPEC } from '@/lib/tutor/__tests__/fixtures';

const clone = (): ConceptGraphSpec => structuredClone(MINI_SPEC);

describe('diffGraphs', () => {
  it('reports no change for an identical graph, ignoring key order and empty optional fields', () => {
    const next = clone();
    next.concepts = next.concepts.map(({ keywords, name, id }) => ({ name, id, keywords, description: '  ', misconceptions: undefined }));
    // Restore the misconceptions the reordering dropped, in a different key order.
    next.concepts[4] = { ...next.concepts[4], misconceptions: MINI_SPEC.concepts[4].misconceptions!.map(({ probe, id, description }) => ({ probe, description, id })) };
    expect(diffGraphs(MINI_SPEC, next).empty).toBe(true);
  });

  it('treats everything as added when there is no published graph', () => {
    const diff = diffGraphs(null, MINI_SPEC);
    expect(diff.addedConcepts).toHaveLength(MINI_SPEC.concepts.length);
    expect(diff.addedEdges).toHaveLength(MINI_SPEC.edges.length);
    expect(diff.removedConcepts).toEqual([]);
    expect(diff.defaultsChanged).toBe(false);
  });

  it('lists added, removed and changed concepts and edges', () => {
    const next = clone();
    next.concepts = next.concepts.filter((c) => c.id !== 'vanishing_gradients');
    next.edges = next.edges.filter((e) => e.to !== 'vanishing_gradients');
    next.concepts.push({ id: 'relu', name: 'ReLU' });
    next.edges.push({ from: 'derivatives', to: 'relu' });
    next.concepts[0] = { ...next.concepts[0], name: 'Derivatives (calculus)', keywords: ['slope'] };

    const diff = diffGraphs(MINI_SPEC, next);
    expect(diff.addedConcepts).toEqual(['relu']);
    expect(diff.removedConcepts).toEqual(['vanishing_gradients']);
    expect(diff.changedConcepts).toEqual([{ conceptId: 'derivatives', fields: ['name', 'keywords'] }]);
    expect(diff.addedEdges).toEqual([{ from: 'derivatives', to: 'relu' }]);
    expect(diff.removedEdges).toEqual([{ from: 'backprop', to: 'vanishing_gradients' }]);
    expect(diff.empty).toBe(false);
  });

  it('notices course and default parameter changes', () => {
    const next = { ...clone(), course: 'renamed', defaults: { bkt: { ...MINI_SPEC.defaults.bkt, pInit: 0.4 } } };
    const diff = diffGraphs(MINI_SPEC, next);
    expect(diff.courseChanged).toBe(true);
    expect(diff.defaultsChanged).toBe(true);
    expect(diff.empty).toBe(false);
  });
});
