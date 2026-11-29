import type { BktParams, ConceptGraphSpec } from '@/lib/tutor/types';

/**
 * Non-throwing validation of a ConceptGraphSpec for editors: collects every problem instead of
 * stopping at the first, and adds authoring checks the runtime graph does not need. Pure and
 * browser-safe. `new ConceptGraph(spec)` stays the final gate before publishing.
 *
 * Errors block publishing; warnings are shown but allowed.
 */
export type GraphIssueCode =
  | 'invalid_spec'
  | 'missing_course'
  | 'invalid_version'
  | 'invalid_bkt'
  | 'empty_concept_id'
  | 'invalid_concept_id'
  | 'duplicate_concept_id'
  | 'empty_concept_name'
  | 'invalid_keywords'
  | 'duplicate_misconception_id'
  | 'invalid_misconception_id'
  | 'empty_misconception_description'
  | 'empty_probe'
  | 'unknown_edge_concept'
  | 'self_loop'
  | 'duplicate_edge'
  | 'cycle'
  | 'no_concepts'
  | 'few_keywords'
  | 'missing_description'
  | 'isolated_concept';

export interface GraphIssue {
  code: GraphIssueCode;
  message: string;
  /** Concept the issue is about, so the editor can link to it. */
  conceptId?: string;
  edge?: { from: string; to: string };
}

export interface GraphValidation {
  errors: GraphIssue[];
  warnings: GraphIssue[];
}

export const CONCEPT_ID_PATTERN = /^[a-z][a-z0-9_]*$/;
export const MIN_RECOMMENDED_KEYWORDS = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProbability(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function bktProblems(params: Partial<BktParams> | undefined, merged: Partial<BktParams>, label: string): string[] {
  const problems: string[] = [];
  for (const key of ['pInit', 'pTransit', 'pSlip', 'pGuess'] as const) {
    const value = params?.[key];
    if (value !== undefined && !isProbability(value)) problems.push(`${label}.${key} must be a probability in [0, 1]`);
  }
  const { pSlip, pGuess } = merged;
  if (isProbability(pSlip) && isProbability(pGuess) && pSlip + pGuess >= 1) {
    problems.push(`${label}: pSlip + pGuess must be < 1 for answers to carry information`);
  }
  return problems;
}

/** Concept ids that sit on a cycle (Kahn's algorithm leftovers), in spec order. */
function conceptsOnCycles(ids: string[], edges: Array<{ from: string; to: string }>): string[] {
  const inDegree = new Map(ids.map((id) => [id, 0]));
  const dependents = new Map(ids.map((id) => [id, [] as string[]]));
  for (const { from, to } of edges) {
    if (!inDegree.has(from) || !inDegree.has(to) || from === to) continue;
    inDegree.set(to, inDegree.get(to)! + 1);
    dependents.get(from)!.push(to);
  }
  const ready = ids.filter((id) => inDegree.get(id) === 0);
  const done = new Set<string>();
  while (ready.length > 0) {
    const id = ready.shift()!;
    done.add(id);
    for (const next of dependents.get(id)!) {
      const remaining = inDegree.get(next)! - 1;
      inDegree.set(next, remaining);
      if (remaining === 0) ready.push(next);
    }
  }
  return ids.filter((id) => !done.has(id));
}

/** Would adding `from -> to` create a cycle? Used by the editor to disable invalid prerequisites. */
export function wouldCreateCycle(spec: Pick<ConceptGraphSpec, 'edges'>, from: string, to: string): boolean {
  if (from === to) return true;
  // A cycle appears iff `from` is already reachable from `to`.
  const dependents = new Map<string, string[]>();
  for (const edge of spec.edges) {
    dependents.set(edge.from, [...(dependents.get(edge.from) ?? []), edge.to]);
  }
  const stack = [to];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === from) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(dependents.get(id) ?? []));
  }
  return false;
}

export function validateGraphSpec(input: unknown): GraphValidation {
  const errors: GraphIssue[] = [];
  const warnings: GraphIssue[] = [];

  if (!isRecord(input) || !Array.isArray(input.concepts) || !Array.isArray(input.edges)) {
    errors.push({ code: 'invalid_spec', message: 'A graph needs a "concepts" array and an "edges" array.' });
    return { errors, warnings };
  }
  const spec = input as unknown as ConceptGraphSpec;

  if (typeof spec.course !== 'string' || !spec.course.trim()) {
    errors.push({ code: 'missing_course', message: 'Give the graph a course name.' });
  }
  if (!Number.isInteger(spec.version) || spec.version < 1) {
    errors.push({ code: 'invalid_version', message: 'version must be a positive integer.' });
  }
  const defaults = isRecord(spec.defaults) && isRecord(spec.defaults.bkt) ? (spec.defaults.bkt as Partial<BktParams>) : null;
  if (!defaults || !(['pInit', 'pTransit', 'pSlip', 'pGuess'] as const).every((key) => isProbability(defaults[key]))) {
    errors.push({ code: 'invalid_bkt', message: 'defaults.bkt needs pInit, pTransit, pSlip and pGuess, each in [0, 1].' });
  } else {
    for (const message of bktProblems(defaults, defaults, 'defaults.bkt')) errors.push({ code: 'invalid_bkt', message });
  }

  if (spec.concepts.length === 0) {
    errors.push({ code: 'no_concepts', message: 'Add at least one concept.' });
  }

  const conceptIds = new Set<string>();
  const misconceptionIds = new Set<string>();
  spec.concepts.forEach((raw, index) => {
    const concept = (isRecord(raw) ? raw : {}) as unknown as ConceptGraphSpec['concepts'][number];
    const id = typeof concept.id === 'string' ? concept.id.trim() : '';
    const label = id || `concept #${index + 1}`;

    if (!id) {
      errors.push({ code: 'empty_concept_id', message: `${label} has no id.` });
    } else if (!CONCEPT_ID_PATTERN.test(id)) {
      errors.push({
        code: 'invalid_concept_id',
        conceptId: id,
        message: `"${id}" is not a valid id: use lowercase letters, digits and underscores, starting with a letter.`,
      });
    }
    if (id && conceptIds.has(id)) {
      errors.push({ code: 'duplicate_concept_id', conceptId: id, message: `Two concepts use the id "${id}".` });
    }
    if (id) conceptIds.add(id);

    if (typeof concept.name !== 'string' || !concept.name.trim()) {
      errors.push({ code: 'empty_concept_name', conceptId: id || undefined, message: `${label} has no name.` });
    }
    if (concept.keywords !== undefined && (!Array.isArray(concept.keywords) || concept.keywords.some((k) => typeof k !== 'string'))) {
      errors.push({ code: 'invalid_keywords', conceptId: id || undefined, message: `${label}: keywords must be a list of strings.` });
    } else if ((concept.keywords?.filter((k) => k.trim()).length ?? 0) < MIN_RECOMMENDED_KEYWORDS) {
      warnings.push({
        code: 'few_keywords',
        conceptId: id || undefined,
        message: `${label} has fewer than ${MIN_RECOMMENDED_KEYWORDS} keywords; retrieval and concept tagging rely on them.`,
      });
    }
    if (typeof concept.description !== 'string' || !concept.description.trim()) {
      warnings.push({ code: 'missing_description', conceptId: id || undefined, message: `${label} has no description.` });
    }
    if (concept.bkt !== undefined) {
      const merged = { ...(defaults ?? {}), ...(isRecord(concept.bkt) ? concept.bkt : {}) };
      for (const message of bktProblems(isRecord(concept.bkt) ? concept.bkt : undefined, merged, `${label}.bkt`)) {
        errors.push({ code: 'invalid_bkt', conceptId: id || undefined, message });
      }
    }

    (Array.isArray(concept.misconceptions) ? concept.misconceptions : []).forEach((rawMisconception, mIndex) => {
      const misconception = (isRecord(rawMisconception) ? rawMisconception : {}) as {
        id?: unknown;
        description?: unknown;
        probe?: unknown;
      };
      const mId = typeof misconception.id === 'string' ? misconception.id.trim() : '';
      const mLabel = mId || `${label} misconception #${mIndex + 1}`;
      if (!mId || !new RegExp(`^${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.M[1-9][0-9]*$`).test(mId)) {
        errors.push({
          code: 'invalid_misconception_id',
          conceptId: id || undefined,
          message: `${mLabel}: misconception ids must look like "${id || '<concept>'}.M1".`,
        });
      }
      if (mId && misconceptionIds.has(mId)) {
        errors.push({ code: 'duplicate_misconception_id', conceptId: id || undefined, message: `Two misconceptions use the id "${mId}".` });
      }
      if (mId) misconceptionIds.add(mId);
      if (typeof misconception.description !== 'string' || !misconception.description.trim()) {
        errors.push({ code: 'empty_misconception_description', conceptId: id || undefined, message: `${mLabel} has no description.` });
      }
      if (typeof misconception.probe !== 'string' || !misconception.probe.trim()) {
        errors.push({
          code: 'empty_probe',
          conceptId: id || undefined,
          message: `${mLabel} has no probe question; the tutor asks it to confirm the misconception.`,
        });
      }
    });
  });

  const seenEdges = new Set<string>();
  const connected = new Set<string>();
  for (const raw of spec.edges) {
    const edge = { from: String(isRecord(raw) ? raw.from ?? '' : ''), to: String(isRecord(raw) ? raw.to ?? '' : '') };
    const key = `${edge.from}->${edge.to}`;
    if (!conceptIds.has(edge.from) || !conceptIds.has(edge.to)) {
      errors.push({ code: 'unknown_edge_concept', edge, message: `The prerequisite ${edge.from} → ${edge.to} refers to a concept that does not exist.` });
      continue;
    }
    if (edge.from === edge.to) {
      errors.push({ code: 'self_loop', edge, conceptId: edge.from, message: `${edge.from} cannot be its own prerequisite.` });
      continue;
    }
    if (seenEdges.has(key)) {
      errors.push({ code: 'duplicate_edge', edge, message: `The prerequisite ${edge.from} → ${edge.to} is listed twice.` });
      continue;
    }
    seenEdges.add(key);
    connected.add(edge.from);
    connected.add(edge.to);
  }

  const cyclic = conceptsOnCycles([...conceptIds], spec.edges);
  if (cyclic.length > 0) {
    errors.push({
      code: 'cycle',
      message: `These concepts form a prerequisite loop (a concept cannot depend on itself through others): ${cyclic.join(', ')}.`,
    });
  }

  if (conceptIds.size > 1) {
    for (const id of conceptIds) {
      if (!connected.has(id)) {
        warnings.push({
          code: 'isolated_concept',
          conceptId: id,
          message: `${id} has no prerequisites and nothing depends on it; it will appear on its own in the map.`,
        });
      }
    }
  }

  return { errors, warnings };
}
