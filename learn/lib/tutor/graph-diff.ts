import type { ConceptGraphSpec, ConceptSpec } from '@/lib/tutor/types';

/**
 * What publishing `next` over `current` changes, for the editor's publish dialog. Pure.
 *
 * Learner states are keyed by concept id and re-aligned on load (reconcileState), so a removed
 * id drops every student's mastery for that concept, and a renamed id is a remove plus an add.
 */
export interface ConceptChange {
  conceptId: string;
  /** Fields whose value differs: name, description, keywords, misconceptions, bkt. */
  fields: string[];
}

export interface GraphDiff {
  addedConcepts: string[];
  removedConcepts: string[];
  changedConcepts: ConceptChange[];
  addedEdges: Array<{ from: string; to: string }>;
  removedEdges: Array<{ from: string; to: string }>;
  defaultsChanged: boolean;
  courseChanged: boolean;
  /** True when nothing would change. */
  empty: boolean;
}

const COMPARED_FIELDS = ['name', 'description', 'keywords', 'misconceptions', 'bkt'] as const;

/** Stable JSON: object keys sorted, so key order never counts as a change. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function normalizedField(concept: ConceptSpec, field: (typeof COMPARED_FIELDS)[number]): unknown {
  const value = concept[field];
  if (field === 'description') return typeof value === 'string' && value.trim() ? value.trim() : null;
  if (field === 'keywords' || field === 'misconceptions') return Array.isArray(value) && value.length > 0 ? value : null;
  if (field === 'bkt') return value && Object.keys(value).length > 0 ? value : null;
  return value ?? null;
}

const edgeKey = (edge: { from: string; to: string }) => `${edge.from}->${edge.to}`;

export function diffGraphs(current: ConceptGraphSpec | null, next: ConceptGraphSpec): GraphDiff {
  const before = new Map((current?.concepts ?? []).map((c) => [c.id, c]));
  const after = new Map(next.concepts.map((c) => [c.id, c]));

  const addedConcepts = [...after.keys()].filter((id) => !before.has(id));
  const removedConcepts = [...before.keys()].filter((id) => !after.has(id));
  const changedConcepts: ConceptChange[] = [];
  for (const [id, concept] of after) {
    const previous = before.get(id);
    if (!previous) continue;
    const fields = COMPARED_FIELDS.filter(
      (field) => canonical(normalizedField(previous, field)) !== canonical(normalizedField(concept, field))
    );
    if (fields.length > 0) changedConcepts.push({ conceptId: id, fields: [...fields] });
  }

  const beforeEdges = new Map((current?.edges ?? []).map((e) => [edgeKey(e), e]));
  const afterEdges = new Map(next.edges.map((e) => [edgeKey(e), e]));
  const addedEdges = [...afterEdges].filter(([key]) => !beforeEdges.has(key)).map(([, e]) => ({ from: e.from, to: e.to }));
  const removedEdges = [...beforeEdges].filter(([key]) => !afterEdges.has(key)).map(([, e]) => ({ from: e.from, to: e.to }));

  const defaultsChanged = current !== null && canonical(current.defaults) !== canonical(next.defaults);
  const courseChanged = current !== null && current.course !== next.course;

  return {
    addedConcepts,
    removedConcepts,
    changedConcepts,
    addedEdges,
    removedEdges,
    defaultsChanged,
    courseChanged,
    empty:
      addedConcepts.length === 0 &&
      removedConcepts.length === 0 &&
      changedConcepts.length === 0 &&
      addedEdges.length === 0 &&
      removedEdges.length === 0 &&
      !defaultsChanged &&
      !courseChanged,
  };
}
