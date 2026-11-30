/**
 * Reads the provenance an AI draft carries (written by modal/jobs/draft_concept_graph.py) for the
 * review UI: where each concept came from in the slides, how confident each suggested
 * prerequisite is, and what validation dropped. Tolerant: unknown or missing fields are skipped.
 */
export interface ProvenanceSource {
  fileName: string | null;
  title: string | null;
  page: number | null;
}

export interface EdgeProvenance {
  confidence: number;
  reason: string;
  isNew: boolean;
}

export interface DraftProvenance {
  mode: 'new' | 'extend' | null;
  model: string | null;
  generatedAt: string | null;
  lectures: Array<{ title: string; fileName: string | null }>;
  concepts: Map<string, { sources: ProvenanceSource[]; isNew: boolean }>;
  edges: Map<string, EdgeProvenance>;
  dropped: Array<{ kind: string; detail: string; reason: string }>;
}

/** Suggested prerequisites below this confidence are drawn dashed for review. */
export const LOW_CONFIDENCE = 0.6;

export const edgeKey = (from: string, to: string) => `${from}->${to}`;

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

export function parseProvenance(raw: unknown): DraftProvenance {
  const p = isRecord(raw) ? raw : {};
  const concepts = new Map<string, { sources: ProvenanceSource[]; isNew: boolean }>();
  if (isRecord(p.concepts)) {
    for (const [id, value] of Object.entries(p.concepts)) {
      if (!isRecord(value)) continue;
      const sources = (Array.isArray(value.sources) ? value.sources : []).filter(isRecord).map((s) => ({
        fileName: str(s.file_name),
        title: str(s.title),
        page: typeof s.page === 'number' && Number.isFinite(s.page) ? s.page : null,
      }));
      concepts.set(id, { sources, isNew: value.is_new !== false });
    }
  }
  const edges = new Map<string, EdgeProvenance>();
  if (isRecord(p.edges)) {
    for (const [key, value] of Object.entries(p.edges)) {
      if (!isRecord(value)) continue;
      const confidence = typeof value.confidence === 'number' ? Math.max(0, Math.min(1, value.confidence)) : 1;
      edges.set(key, { confidence, reason: str(value.reason) ?? '', isNew: value.is_new !== false });
    }
  }
  return {
    mode: p.mode === 'new' || p.mode === 'extend' ? p.mode : null,
    model: str(p.model),
    generatedAt: str(p.generated_at),
    lectures: (Array.isArray(p.lectures) ? p.lectures : [])
      .filter(isRecord)
      .map((l) => ({ title: str(l.title) ?? str(l.file_name) ?? 'Lecture', fileName: str(l.file_name) })),
    concepts,
    edges,
    dropped: (Array.isArray(p.dropped) ? p.dropped : [])
      .filter(isRecord)
      .map((d) => ({ kind: str(d.kind) ?? 'item', detail: str(d.detail) ?? '', reason: str(d.reason) ?? '' })),
  };
}

/** "1–3, 5" from [3, 1, 2, 5, 2]. */
export function formatPages(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const ranges: string[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j += 1;
    ranges.push(i === j ? `${sorted[i]}` : `${sorted[i]}–${sorted[j]}`);
    i = j;
  }
  return ranges.join(', ');
}

/** "Lecture 6, p. 24–26 · Lecture 7, p. 3" — sources grouped by document, in first-seen order. */
export function formatSources(sources: ProvenanceSource[]): string {
  const groups = new Map<string, number[]>();
  for (const source of sources) {
    const name = source.title ?? source.fileName ?? 'Lecture';
    groups.set(name, [...(groups.get(name) ?? []), ...(source.page !== null ? [source.page] : [])]);
  }
  return [...groups.entries()]
    .map(([name, pages]) => (pages.length > 0 ? `${name}, p. ${formatPages(pages)}` : name))
    .join(' · ');
}
