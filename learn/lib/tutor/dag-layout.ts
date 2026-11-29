import { ConceptGraph } from '@/lib/tutor/concept-graph';
import type { ConceptGraphSpec } from '@/lib/tutor/types';

export interface LayoutNode {
  id: string;
  /** Longest path from any root, so every edge points to a strictly higher layer. */
  layer: number;
  /** Position within the layer, by topological index. */
  order: number;
}

/** Layered (Sugiyama-style, without crossing minimization) layout of the prerequisite DAG. */
export function layoutDag(spec: ConceptGraphSpec): LayoutNode[] {
  const graph = new ConceptGraph(spec);
  const ordered = [...graph.conceptIds].sort((a, b) => graph.topoIndex(a) - graph.topoIndex(b));
  const layer = new Map<string, number>();
  for (const id of ordered) {
    const parents = graph.prerequisitesOf(id);
    layer.set(id, parents.length === 0 ? 0 : Math.max(...parents.map((p) => layer.get(p)!)) + 1);
  }

  const nextOrder = new Map<number, number>();
  return ordered.map((id) => {
    const l = layer.get(id)!;
    const order = nextOrder.get(l) ?? 0;
    nextOrder.set(l, order + 1);
    return { id, layer: l, order };
  });
}

/**
 * Same layout as layoutDag, but never throws: for drafts in the editor that may still contain
 * duplicate ids, unknown or duplicate edges, self-loops or cycles. Invalid edges are ignored and
 * concepts on a cycle are placed after their already-placed prerequisites. On a valid graph the
 * result is identical to layoutDag.
 */
export function layoutSpecTolerant(spec: Pick<ConceptGraphSpec, 'concepts' | 'edges'>): LayoutNode[] {
  const ids: string[] = [];
  for (const concept of spec.concepts) {
    if (typeof concept?.id === 'string' && concept.id && !ids.includes(concept.id)) ids.push(concept.id);
  }
  const known = new Set(ids);
  const prerequisites = new Map(ids.map((id) => [id, [] as string[]]));
  const dependents = new Map(ids.map((id) => [id, [] as string[]]));
  const seen = new Set<string>();
  for (const { from, to } of spec.edges ?? []) {
    const key = `${from}->${to}`;
    if (!known.has(from) || !known.has(to) || from === to || seen.has(key)) continue;
    seen.add(key);
    prerequisites.get(to)!.push(from);
    dependents.get(from)!.push(to);
  }

  // Kahn's algorithm with spec-order ties, exactly as ConceptGraph orders a valid graph.
  const inDegree = new Map(ids.map((id) => [id, prerequisites.get(id)!.length]));
  const ordered: string[] = [];
  const ready = ids.filter((id) => inDegree.get(id) === 0);
  while (ready.length > 0) {
    const id = ready.shift()!;
    ordered.push(id);
    for (const next of dependents.get(id)!) {
      const remaining = inDegree.get(next)! - 1;
      inDegree.set(next, remaining);
      if (remaining === 0) ready.push(next);
    }
  }
  const placed = new Set(ordered);
  ordered.push(...ids.filter((id) => !placed.has(id)));

  const layer = new Map<string, number>();
  for (const id of ordered) {
    const parentLayers = prerequisites.get(id)!.filter((p) => layer.has(p)).map((p) => layer.get(p)!);
    layer.set(id, parentLayers.length === 0 ? 0 : Math.max(...parentLayers) + 1);
  }

  const nextOrder = new Map<number, number>();
  return ordered.map((id) => {
    const l = layer.get(id)!;
    const order = nextOrder.get(l) ?? 0;
    nextOrder.set(l, order + 1);
    return { id, layer: l, order };
  });
}
