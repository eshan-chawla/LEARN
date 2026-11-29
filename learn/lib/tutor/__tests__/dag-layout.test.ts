import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { layoutDag, layoutSpecTolerant } from '@/lib/tutor/dag-layout';
import { ConceptGraph } from '@/lib/tutor/concept-graph';
import { readGraphSpec } from '@/lib/tutor/graph-io';
import { MINI_SPEC } from '@/lib/tutor/__tests__/fixtures';

const COURSE_GRAPH = fileURLToPath(new URL('../../../../data/concept_graph/dl_course.json', import.meta.url));

describe('layoutSpecTolerant', () => {
  it('matches layoutDag exactly on valid graphs', () => {
    expect(layoutSpecTolerant(MINI_SPEC)).toEqual(layoutDag(MINI_SPEC));
    const course = readGraphSpec(COURSE_GRAPH);
    expect(layoutSpecTolerant(course)).toEqual(layoutDag(course));
  });

  it('lays out broken drafts instead of throwing', () => {
    const broken = {
      concepts: [...MINI_SPEC.concepts, { id: 'derivatives', name: 'duplicate' }, { id: '', name: 'no id' }],
      edges: [
        ...MINI_SPEC.edges,
        { from: 'backprop', to: 'derivatives' }, // cycle
        { from: 'nope', to: 'backprop' }, // unknown
        { from: 'chain_rule', to: 'chain_rule' }, // self-loop
        { from: 'derivatives', to: 'chain_rule' }, // duplicate
      ],
    };
    expect(() => layoutDag({ ...MINI_SPEC, ...broken })).toThrow();
    const nodes = layoutSpecTolerant(broken);
    expect(nodes.map((n) => n.id).sort()).toEqual(MINI_SPEC.concepts.map((c) => c.id).sort());
    expect(layoutSpecTolerant({ concepts: [], edges: [] })).toEqual([]);
  });
});

describe('layoutDag', () => {
  const nodes = layoutDag(MINI_SPEC);
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));

  it('places every concept exactly once', () => {
    expect(nodes.map((n) => n.id).sort()).toEqual(MINI_SPEC.concepts.map((c) => c.id).sort());
  });

  it('every edge goes to a higher layer', () => {
    for (const edge of MINI_SPEC.edges) expect(byId[edge.to].layer).toBeGreaterThan(byId[edge.from].layer);
  });

  it('roots are layer 0 and layer = longest path from a root', () => {
    expect(byId.derivatives.layer).toBe(0);
    expect(byId.matrix_multiplication.layer).toBe(0);
    expect(byId.backprop.layer).toBe(2); // derivatives → chain_rule → backprop, not matrix_multiplication → backprop
    expect(byId.vanishing_gradients.layer).toBe(3);
  });

  it('orders within a layer by topological index', () => {
    const graph = new ConceptGraph(MINI_SPEC);
    for (const layer of new Set(nodes.map((n) => n.layer))) {
      const row = nodes.filter((n) => n.layer === layer).sort((a, b) => a.order - b.order);
      expect(row.map((n) => n.order)).toEqual(row.map((_, i) => i));
      const topo = row.map((n) => graph.topoIndex(n.id));
      expect(topo).toEqual([...topo].sort((a, b) => a - b));
    }
  });
});
