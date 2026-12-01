import { describe, expect, it } from 'vitest';
import {
  applyPlacements,
  compareContent,
  contentKey,
  isContentFilter,
  matchesFilter,
  nextPosition,
  normalizeSections,
  planContentMove,
  sectionEntries,
  type ContentEntry,
  type PlacementUpdate,
} from '@/lib/class-content/order';

function book(id: string, sectionId: string | null, position: number, uploadedAt = '2026-01-01T00:00:00Z'): ContentEntry {
  return { kind: 'book', id, sectionId, position, uploadedAt };
}
function video(id: string, sectionId: string | null, position: number, uploadedAt = '2026-01-01T00:00:00Z'): ContentEntry {
  return { kind: 'video', id, sectionId, position, uploadedAt };
}

/** Applies updates and returns each section's keys in display order. */
function layout(entries: ContentEntry[], updates: PlacementUpdate[]) {
  const next = entries.map((entry) => {
    const update = updates.find((u) => u.kind === entry.kind && u.id === entry.id);
    return update ? { ...entry, sectionId: update.sectionId, position: update.position } : entry;
  });
  const sections = [...new Set(next.map((entry) => entry.sectionId))];
  return Object.fromEntries(sections.map((id) => [String(id), sectionEntries(next, id).map(contentKey)]));
}

describe('compareContent', () => {
  it('orders by position, then upload time, then PDFs before videos', () => {
    const entries = [
      video('v1', 's', 1),
      book('b2', 's', 0, '2026-01-02T00:00:00Z'),
      book('b1', 's', 0, '2026-01-01T00:00:00Z'),
      video('v0', 's', 1),
      book('b3', 's', 1),
    ];
    expect([...entries].sort(compareContent).map(contentKey)).toEqual(['book:b1', 'book:b2', 'book:b3', 'video:v0', 'video:v1']);
  });
});

describe('filters', () => {
  it('matches kinds per filter', () => {
    expect(matchesFilter('book', 'all')).toBe(true);
    expect(matchesFilter('video', 'all')).toBe(true);
    expect(matchesFilter('book', 'resources')).toBe(true);
    expect(matchesFilter('video', 'resources')).toBe(false);
    expect(matchesFilter('book', 'videos')).toBe(false);
    expect(matchesFilter('video', 'videos')).toBe(true);
  });

  it('recognises filter values', () => {
    expect(isContentFilter('videos')).toBe(true);
    expect(isContentFilter('books')).toBe(false);
    expect(isContentFilter(undefined)).toBe(false);
  });
});

describe('nextPosition', () => {
  it('appends after the highest position, ignoring other sections', () => {
    const entries = [book('b1', 's', 0), video('v1', 's', 5), book('b2', null, 9)];
    expect(nextPosition(entries, 's')).toBe(6);
    expect(nextPosition(entries, null)).toBe(10);
    expect(nextPosition(entries, 'empty')).toBe(0);
  });
});

describe('normalizeSections', () => {
  it('treats unknown section ids as Unassigned', () => {
    const entries = normalizeSections([book('b1', 'gone', 0), video('v1', 's', 0)], ['s']);
    expect(entries.map((entry) => entry.sectionId)).toEqual([null, 's']);
  });
});

describe('planContentMove', () => {
  const entries = [
    book('b1', 's1', 0),
    video('v1', 's1', 1),
    book('b2', 's1', 2),
    video('v2', 's2', 0),
    book('b3', 's2', 1),
    video('v3', null, 0),
  ];

  it('reorders a video within its section', () => {
    const updates = planContentMove(entries, {
      dragged: { kind: 'video', id: 'v1' },
      targetSectionId: 's1',
      targetKey: 'book:b1',
      placement: 'before',
    });
    expect(layout(entries, updates).s1).toEqual(['video:v1', 'book:b1', 'book:b2']);
    // Only rows whose position changed are written.
    expect(updates.map(contentKey).sort()).toEqual(['book:b1', 'video:v1']);
  });

  it('moves a video into another section after a PDF, renumbering both sections', () => {
    const updates = planContentMove(entries, {
      dragged: { kind: 'video', id: 'v1' },
      targetSectionId: 's2',
      targetKey: 'book:b3',
      placement: 'after',
    });
    const result = layout(entries, updates);
    expect(result.s1).toEqual(['book:b1', 'book:b2']);
    expect(result.s2).toEqual(['video:v2', 'book:b3', 'video:v1']);
    expect(updates).toContainEqual({ kind: 'video', id: 'v1', sectionId: 's2', position: 2 });
    expect(updates).toContainEqual({ kind: 'book', id: 'b2', sectionId: 's1', position: 1 });
  });

  it('moves an unassigned video to the end of a section when dropped inside it', () => {
    const updates = planContentMove(entries, { dragged: { kind: 'video', id: 'v3' }, targetSectionId: 's1', placement: 'inside' });
    expect(updates).toEqual([{ kind: 'video', id: 'v3', sectionId: 's1', position: 3 }]);
  });

  it('moves content into an empty section', () => {
    const updates = planContentMove(entries, { dragged: { kind: 'book', id: 'b1' }, targetSectionId: 'empty', placement: 'inside' });
    expect(layout(entries, updates)).toMatchObject({ empty: ['book:b1'], s1: ['video:v1', 'book:b2'] });
  });

  it('moves content back to Unassigned', () => {
    const updates = planContentMove(entries, {
      dragged: { kind: 'book', id: 'b3' },
      targetSectionId: null,
      targetKey: 'video:v3',
      placement: 'before',
    });
    expect(layout(entries, updates).null).toEqual(['book:b3', 'video:v3']);
  });

  it('keeps hidden items in place when the view is filtered to videos', () => {
    // With the filter on "Videos", s1 shows only v1. Dropping v2 after v1 lands right after v1 in
    // the full list, ahead of the hidden b2.
    const updates = planContentMove(entries, {
      dragged: { kind: 'video', id: 'v2' },
      targetSectionId: 's1',
      targetKey: 'video:v1',
      placement: 'after',
    });
    expect(layout(entries, updates).s1).toEqual(['book:b1', 'video:v1', 'video:v2', 'book:b2']);
  });

  it('falls back to the end when the target item is not in the section', () => {
    const updates = planContentMove(entries, {
      dragged: { kind: 'book', id: 'b1' },
      targetSectionId: 's2',
      targetKey: 'book:missing',
      placement: 'before',
    });
    expect(layout(entries, updates).s2).toEqual(['video:v2', 'book:b3', 'book:b1']);
  });

  it('is a no-op when dropping an item onto itself or its current slot', () => {
    expect(planContentMove(entries, { dragged: { kind: 'video', id: 'v1' }, targetSectionId: 's1', targetKey: 'video:v1', placement: 'before' })).toEqual([]);
    expect(planContentMove(entries, { dragged: { kind: 'video', id: 'v1' }, targetSectionId: 's1', targetKey: 'book:b2', placement: 'before' })).toEqual([]);
  });

  it('returns nothing for an unknown item', () => {
    expect(planContentMove(entries, { dragged: { kind: 'video', id: 'nope' }, targetSectionId: 's1', placement: 'inside' })).toEqual([]);
  });

  it('does not confuse a book and a video that share an id', () => {
    const shared = [book('x', 's1', 0), video('x', 's1', 1)];
    const updates = planContentMove(shared, { dragged: { kind: 'video', id: 'x' }, targetSectionId: 's1', targetKey: 'book:x', placement: 'before' });
    expect(layout(shared, updates).s1).toEqual(['video:x', 'book:x']);
  });
});

describe('applyPlacements', () => {
  it('updates only rows of the given kind', () => {
    const rows = [
      { id: 'a', section_id: null, position: 0, title: 'A' },
      { id: 'b', section_id: 's', position: 1, title: 'B' },
    ];
    const updates: PlacementUpdate[] = [
      { kind: 'video', id: 'a', sectionId: 's', position: 4 },
      { kind: 'book', id: 'b', sectionId: null, position: 0 },
    ];
    expect(applyPlacements(rows, updates, 'video')).toEqual([
      { id: 'a', section_id: 's', position: 4, title: 'A' },
      { id: 'b', section_id: 's', position: 1, title: 'B' },
    ]);
  });
});
