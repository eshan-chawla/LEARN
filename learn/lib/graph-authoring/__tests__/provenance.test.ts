import { describe, expect, it } from 'vitest';
import { edgeKey, formatPages, formatSources, parseProvenance } from '@/lib/graph-authoring/provenance';

describe('parseProvenance', () => {
  it('reads the AI job output', () => {
    const p = parseProvenance({
      mode: 'extend',
      model: 'gemini-2.5-flash',
      generated_at: '2026-11-30T10:00:00Z',
      lectures: [{ book_id: 'b1', title: 'Lecture 6', file_name: 'l6.pdf' }],
      concepts: { attention: { sources: [{ file_name: 'l6.pdf', title: 'Lecture 6', page: 24 }], is_new: true }, backprop: { sources: [], is_new: false } },
      edges: { [edgeKey('backprop', 'attention')]: { confidence: 0.4, reason: 'Uses gradients', is_new: true } },
      dropped: [{ kind: 'edge', detail: 'a->b', reason: 'cycle' }],
    });
    expect(p.mode).toBe('extend');
    expect(p.lectures).toEqual([{ title: 'Lecture 6', fileName: 'l6.pdf' }]);
    expect(p.concepts.get('attention')).toEqual({ sources: [{ fileName: 'l6.pdf', title: 'Lecture 6', page: 24 }], isNew: true });
    expect(p.concepts.get('backprop')?.isNew).toBe(false);
    expect(p.edges.get('backprop->attention')).toEqual({ confidence: 0.4, reason: 'Uses gradients', isNew: true });
    expect(p.dropped).toEqual([{ kind: 'edge', detail: 'a->b', reason: 'cycle' }]);
  });

  it('tolerates junk and manual drafts', () => {
    const p = parseProvenance({ concepts: { x: 'nope' }, edges: [], dropped: 'x', mode: 'weird' });
    expect(p.mode).toBeNull();
    expect(p.concepts.size).toBe(0);
    expect(p.edges.size).toBe(0);
    expect(p.dropped).toEqual([]);
    expect(parseProvenance(null).lectures).toEqual([]);
  });

  it('clamps confidence', () => {
    expect(parseProvenance({ edges: { 'a->b': { confidence: 3 } } }).edges.get('a->b')?.confidence).toBe(1);
  });
});

describe('formatSources', () => {
  it('compresses page ranges per document', () => {
    expect(formatPages([3, 1, 2, 5, 2])).toBe('1–3, 5');
    expect(
      formatSources([
        { title: 'Lecture 6', fileName: 'l6.pdf', page: 26 },
        { title: 'Lecture 6', fileName: 'l6.pdf', page: 24 },
        { title: 'Lecture 6', fileName: 'l6.pdf', page: 25 },
        { title: null, fileName: 'l7.pdf', page: 3 },
        { title: 'Notes', fileName: null, page: null },
      ])
    ).toBe('Lecture 6, p. 24–26 · l7.pdf, p. 3 · Notes');
  });
});
