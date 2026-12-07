import { describe, expect, it } from 'vitest';
import { UNPLACED_VIDEO_POSITION } from '@/lib/class-content/load';
import {
  buildContentTree,
  countByFilter,
  filterContentTree,
  findTreeItem,
  matchesQuery,
  moduleBookIds,
  normalizeSearchText,
  pdfSourceMeta,
  type TreeBookRow,
  type TreeSectionRow,
  type TreeVideoRow,
} from '@/lib/class-content/tree';
import { summarizeKinds } from '@/lib/class-content/format';

const T0 = '2026-01-01T00:00:00Z';
const T1 = '2026-01-02T00:00:00Z';

function section(id: string, title: string, position: number): TreeSectionRow {
  return { id, title, position };
}
function book(id: string, sectionId: string | null, position: number, title = id, uploadedAt = T0): TreeBookRow {
  return { id, title, section_id: sectionId, position, uploaded_at: uploadedAt, processing_status: 'completed' };
}
function video(id: string, sectionId: string | null, position: number, title = id, uploadedAt = T0): TreeVideoRow {
  return { id, title, section_id: sectionId, position, uploaded_at: uploadedAt, processing_status: 'completed', duration: 600 };
}

function shape(tree: ReturnType<typeof buildContentTree>) {
  return tree.sections.map((s) => [s.id, s.items.map((item) => `${item.kind}:${item.id}`)]);
}

describe('buildContentTree', () => {
  it('orders sections by position and mixes PDFs and videos by position inside each', () => {
    const tree = buildContentTree(
      [section('s2', 'Second', 1), section('s1', 'First', 0)],
      [book('b1', 's1', 0), book('b2', 's1', 2), book('b3', 's2', 0)],
      [video('v1', 's1', 1), video('v2', 's2', 1)]
    );
    expect(shape(tree)).toEqual([
      ['s1', ['book:b1', 'video:v1', 'book:b2']],
      ['s2', ['book:b3', 'video:v2']],
    ]);
  });

  it('moves items whose section no longer exists to Unassigned instead of dropping them', () => {
    const tree = buildContentTree([section('s1', 'First', 0)], [book('b1', 'deleted', 0), book('b2', 's1', 0)], []);
    expect(shape(tree)).toEqual([
      ['s1', ['book:b2']],
      [null, ['book:b1']],
    ]);
    expect(tree.sections[1].title).toBe('Unassigned');
  });

  it('keeps empty sections and omits Unassigned when nothing is unassigned', () => {
    const tree = buildContentTree([section('s1', 'First', 0), section('s2', 'Empty', 1)], [book('b1', 's1', 0)], []);
    expect(shape(tree)).toEqual([
      ['s1', ['book:b1']],
      ['s2', []],
    ]);
  });

  it('puts videos after PDFs in Unassigned when the placement migration is missing', () => {
    const tree = buildContentTree(
      [],
      [book('b1', null, 0, 'b1', T1)],
      [video('v1', null, UNPLACED_VIDEO_POSITION, 'v1', T0)]
    );
    expect(shape(tree)).toEqual([[null, ['book:b1', 'video:v1']]]);
  });
});

describe('filterContentTree', () => {
  const tree = buildContentTree(
    [section('s1', 'Week 1', 0), section('s2', 'Week 2', 1), section('s3', 'Empty', 2)],
    [book('b1', 's1', 0, 'Backpropagation notes'), book('b2', 's2', 0, 'Réseaux de neurones')],
    [video('v1', 's1', 1, 'Lecture 1: Gradient descent')]
  );

  it('keeps every section, empty ones included, with no filter or search', () => {
    const result = filterContentTree(tree, 'all');
    expect(result.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
  });

  it('filters by kind and drops sections left with no matches', () => {
    const videos = filterContentTree(tree, 'videos');
    expect(videos.map((s) => [s.id, s.items.map((item) => item.id), s.totalCount])).toEqual([['s1', ['v1'], 2]]);

    const resources = filterContentTree(tree, 'resources');
    expect(resources.map((s) => [s.id, s.items.map((item) => item.id)])).toEqual([
      ['s1', ['b1']],
      ['s2', ['b2']],
    ]);
  });

  it('searches titles ignoring case, accents and word order', () => {
    expect(filterContentTree(tree, 'all', 'reseaux').map((s) => s.id)).toEqual(['s2']);
    expect(filterContentTree(tree, 'all', 'DESCENT gradient').flatMap((s) => s.items.map((item) => item.id))).toEqual(['v1']);
    expect(filterContentTree(tree, 'resources', 'gradient')).toEqual([]);
    expect(filterContentTree(tree, 'all', '   ').map((s) => s.id)).toEqual(['s1', 's2', 's3']);
  });
});

describe('search helpers', () => {
  it('normalizes text', () => {
    expect(normalizeSearchText('  Équations   Différentielles ')).toBe('equations differentielles');
  });

  it('requires every query word', () => {
    expect(matchesQuery('Lecture 3 — Attention', 'attention lecture')).toBe(true);
    expect(matchesQuery('Lecture 3 — Attention', 'attention softmax')).toBe(false);
  });
});

describe('tree lookups', () => {
  const tree = buildContentTree(
    [section('s1', 'Module A', 0)],
    [book('b1', 's1', 0, 'Chapter 1'), book('b2', 's1', 2, 'Chapter 2'), book('b3', null, 0, 'Loose')],
    [video('v1', 's1', 1, 'Lecture')]
  );

  it('counts items by filter', () => {
    expect(countByFilter(tree)).toEqual({ all: 4, resources: 3, videos: 1 });
  });

  it('finds an item with its section', () => {
    expect(findTreeItem(tree, 'video', 'v1')?.section.id).toBe('s1');
    expect(findTreeItem(tree, 'book', 'v1')).toBeNull();
  });

  it('lists module PDFs for a book, and none for an unassigned one', () => {
    expect(moduleBookIds(tree, 'b2')).toEqual(['b1', 'b2']);
    expect(moduleBookIds(tree, 'b3')).toEqual([]);
    expect(moduleBookIds(tree, 'missing')).toEqual([]);
  });

  it('labels PDF sources with their module', () => {
    expect(pdfSourceMeta(tree)).toEqual({
      b1: { title: 'Chapter 1', moduleTitle: 'Module A' },
      b2: { title: 'Chapter 2', moduleTitle: 'Module A' },
      b3: { title: 'Loose', moduleTitle: 'Unassigned' },
    });
  });

  it('summarizes kinds', () => {
    expect(summarizeKinds(tree.sections[0].items)).toBe('2 PDFs · 1 video');
    expect(summarizeKinds([])).toBe('Empty');
  });
});
