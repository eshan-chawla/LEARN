import { CONCEPT_ID_PATTERN, wouldCreateCycle } from '@/lib/tutor/graph-validate';
import type { ConceptGraphSpec, ConceptSpec, MisconceptionSpec } from '@/lib/tutor/types';

/**
 * Pure, immutable edits on a ConceptGraphSpec for the instructor editor. Each function returns a
 * new spec and never mutates its input, so the editor can keep undo-free React state simply.
 */
export const DEFAULT_BKT = { pInit: 0.3, pTransit: 0.1, pSlip: 0.1, pGuess: 0.2 } as const;

export function emptySpec(course = ''): ConceptGraphSpec {
  return { version: 1, course, defaults: { bkt: { ...DEFAULT_BKT } }, concepts: [], edges: [] };
}

/** "Softmax & Cross-Entropy" → "softmax_cross_entropy"; always a valid concept id. */
export function slugifyConceptId(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const id = slug && /^[a-z]/.test(slug) ? slug : `c_${slug || 'concept'}`;
  return CONCEPT_ID_PATTERN.test(id) ? id : 'concept';
}

/** `base`, or `base_2`, `base_3`, ... — the first id not already in the graph. */
export function uniqueConceptId(spec: ConceptGraphSpec, base: string): string {
  const taken = new Set(spec.concepts.map((c) => c.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
  }
}

export function addConcept(spec: ConceptGraphSpec, name: string): { spec: ConceptGraphSpec; id: string } {
  const id = uniqueConceptId(spec, slugifyConceptId(name || 'New concept'));
  const concept: ConceptSpec = { id, name: name.trim() || 'New concept', description: '', keywords: [], misconceptions: [] };
  return { spec: { ...spec, concepts: [...spec.concepts, concept] }, id };
}

/** Field edits other than the id (see renameConceptId) and misconceptions (see below). */
export function updateConcept(
  spec: ConceptGraphSpec,
  id: string,
  patch: Partial<Pick<ConceptSpec, 'name' | 'description' | 'keywords' | 'bkt'>>
): ConceptGraphSpec {
  return { ...spec, concepts: spec.concepts.map((c) => (c.id === id ? { ...c, ...patch } : c)) };
}

/**
 * Renames a concept id everywhere it is referenced (edges and its misconception ids). Only for
 * concepts that were never published: learner states are keyed by id, so renaming a published
 * concept would silently drop every student's mastery for it. Returns null if the new id is
 * invalid or taken.
 */
export function renameConceptId(spec: ConceptGraphSpec, oldId: string, newId: string): ConceptGraphSpec | null {
  if (oldId === newId) return spec;
  if (!CONCEPT_ID_PATTERN.test(newId) || spec.concepts.some((c) => c.id === newId)) return null;
  return {
    ...spec,
    concepts: spec.concepts.map((c) =>
      c.id !== oldId
        ? c
        : {
            ...c,
            id: newId,
            misconceptions: c.misconceptions?.map((m) => ({ ...m, id: m.id.replace(`${oldId}.`, `${newId}.`) })),
          }
    ),
    edges: spec.edges.map((e) => ({ from: e.from === oldId ? newId : e.from, to: e.to === oldId ? newId : e.to })),
  };
}

/** Removes a concept and every edge touching it. */
export function removeConcept(spec: ConceptGraphSpec, id: string): ConceptGraphSpec {
  return {
    ...spec,
    concepts: spec.concepts.filter((c) => c.id !== id),
    edges: spec.edges.filter((e) => e.from !== id && e.to !== id),
  };
}

export function prerequisitesOf(spec: ConceptGraphSpec, id: string): string[] {
  return spec.edges.filter((e) => e.to === id).map((e) => e.from);
}

export function dependentsOf(spec: ConceptGraphSpec, id: string): string[] {
  return spec.edges.filter((e) => e.from === id).map((e) => e.to);
}

/**
 * Concepts that can be added as prerequisites of `id` without creating a loop (excluding the
 * ones it already has). The editor shows only these.
 */
export function allowedPrerequisites(spec: ConceptGraphSpec, id: string): string[] {
  const current = new Set(prerequisitesOf(spec, id));
  return spec.concepts
    .map((c) => c.id)
    .filter((candidate) => candidate !== id && !current.has(candidate) && !wouldCreateCycle(spec, candidate, id));
}

/** Adds `from -> to`; returns null (no change) if it would create a cycle or already exists. */
export function addEdge(spec: ConceptGraphSpec, from: string, to: string): ConceptGraphSpec | null {
  if (spec.edges.some((e) => e.from === from && e.to === to)) return null;
  if (wouldCreateCycle(spec, from, to)) return null;
  return { ...spec, edges: [...spec.edges, { from, to }] };
}

export function removeEdge(spec: ConceptGraphSpec, from: string, to: string): ConceptGraphSpec {
  return { ...spec, edges: spec.edges.filter((e) => !(e.from === from && e.to === to)) };
}

function nextMisconceptionId(concept: ConceptSpec): string {
  const used = new Set((concept.misconceptions ?? []).map((m) => m.id));
  for (let n = 1; ; n += 1) {
    if (!used.has(`${concept.id}.M${n}`)) return `${concept.id}.M${n}`;
  }
}

export function addMisconception(spec: ConceptGraphSpec, conceptId: string): { spec: ConceptGraphSpec; id: string | null } {
  const concept = spec.concepts.find((c) => c.id === conceptId);
  if (!concept) return { spec, id: null };
  const id = nextMisconceptionId(concept);
  const misconception: MisconceptionSpec = { id, description: '', probe: '' };
  return {
    spec: updateMisconceptions(spec, conceptId, [...(concept.misconceptions ?? []), misconception]),
    id,
  };
}

export function updateMisconception(
  spec: ConceptGraphSpec,
  conceptId: string,
  misconceptionId: string,
  patch: Partial<Pick<MisconceptionSpec, 'description' | 'probe'>>
): ConceptGraphSpec {
  const concept = spec.concepts.find((c) => c.id === conceptId);
  if (!concept) return spec;
  return updateMisconceptions(
    spec,
    conceptId,
    (concept.misconceptions ?? []).map((m) => (m.id === misconceptionId ? { ...m, ...patch } : m))
  );
}

export function removeMisconception(spec: ConceptGraphSpec, conceptId: string, misconceptionId: string): ConceptGraphSpec {
  const concept = spec.concepts.find((c) => c.id === conceptId);
  if (!concept) return spec;
  return updateMisconceptions(
    spec,
    conceptId,
    (concept.misconceptions ?? []).filter((m) => m.id !== misconceptionId)
  );
}

function updateMisconceptions(spec: ConceptGraphSpec, conceptId: string, misconceptions: MisconceptionSpec[]): ConceptGraphSpec {
  return { ...spec, concepts: spec.concepts.map((c) => (c.id === conceptId ? { ...c, misconceptions } : c)) };
}

/** Splits a comma/newline separated keyword string, trimming and de-duplicating (case-insensitive). */
export function parseKeywords(text: string): string[] {
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const raw of text.split(/[,\n]/)) {
    const keyword = raw.trim();
    if (keyword && !seen.has(keyword.toLowerCase())) {
      seen.add(keyword.toLowerCase());
      keywords.push(keyword);
    }
  }
  return keywords;
}
