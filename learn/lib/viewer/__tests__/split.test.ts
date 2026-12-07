import { describe, expect, it } from 'vitest';
import {
  canSplit,
  navigatorClickAction,
  parseSplit,
  viewerHref,
  writeSplitParams,
  type SplitTarget,
  type ViewerItemRef,
} from '@/lib/viewer/split';

const video = (id: string): ViewerItemRef => ({ kind: 'video', id });
const book = (id: string): ViewerItemRef => ({ kind: 'book', id });
const params = (query: string) => new URLSearchParams(query);

describe('canSplit', () => {
  it('allows a PDF beside a video or another PDF, and a video beside a PDF', () => {
    expect(canSplit(video('v1'), book('b1'))).toBe(true);
    expect(canSplit(book('b1'), book('b2'))).toBe(true);
    expect(canSplit(book('b1'), video('v1'))).toBe(true);
  });

  it('rejects the same item and a video beside a video', () => {
    expect(canSplit(book('b1'), book('b1'))).toBe(false);
    expect(canSplit(video('v1'), video('v2'))).toBe(false);
  });
});

describe('parseSplit', () => {
  it('reads a PDF split with its page', () => {
    expect(parseSplit(params('split=book:abc-123&sp=12'), video('v1'))).toEqual({ kind: 'book', id: 'abc-123', page: 12, seconds: null });
  });

  it('reads a video split with its start time in either format', () => {
    expect(parseSplit(params('split=video:v9&st=95'), book('b1'))?.seconds).toBe(95);
    expect(parseSplit(params('split=video:v9&st=1m5s'), book('b1'))?.seconds).toBe(65);
  });

  it('ignores missing, malformed and disallowed values', () => {
    expect(parseSplit(params(''), video('v1'))).toBeNull();
    expect(parseSplit(params('split=notes'), video('v1'))).toBeNull();
    expect(parseSplit(params('split=book:'), video('v1'))).toBeNull();
    expect(parseSplit(params('split=slides:x'), video('v1'))).toBeNull();
    expect(parseSplit(params('split=book:a/b'), video('v1'))).toBeNull();
    expect(parseSplit(params('split=video:v2'), video('v1'))).toBeNull();
    expect(parseSplit(params('split=book:b1'), book('b1'))).toBeNull();
    expect(parseSplit(null, book('b1'))).toBeNull();
  });

  it('ignores a page that is not a positive integer, and positions of the other kind', () => {
    expect(parseSplit(params('split=book:b2&sp=0'), book('b1'))?.page).toBeNull();
    expect(parseSplit(params('split=book:b2&sp=x'), book('b1'))?.page).toBeNull();
    expect(parseSplit(params('split=book:b2&st=40'), book('b1'))?.seconds).toBeNull();
  });
});

describe('writeSplitParams', () => {
  it('round-trips through parseSplit and keeps other params', () => {
    const split: SplitTarget = { kind: 'book', id: 'b2', page: 4, seconds: null };
    const next = writeSplitParams(params('t=30&ask-ai=open'), split);
    expect(next.get('t')).toBe('30');
    expect(next.get('ask-ai')).toBe('open');
    expect(parseSplit(next, video('v1'))).toEqual(split);
  });

  it('clears the split', () => {
    const next = writeSplitParams(params('split=book:b2&sp=4&t=30'), null);
    expect(next.toString()).toBe('t=30');
  });

  it('leaves out the first page and time zero', () => {
    expect(writeSplitParams(params(''), { kind: 'book', id: 'b2', page: 1, seconds: null }).toString()).toBe('split=book%3Ab2');
    expect(writeSplitParams(params(''), { kind: 'video', id: 'v2', page: null, seconds: 0 }).toString()).toBe('split=video%3Av2');
  });
});

describe('navigatorClickAction', () => {
  it('opens the other kind beside the main item', () => {
    expect(navigatorClickAction(video('v1'), null, book('b1'))).toBe('split');
    expect(navigatorClickAction(book('b1'), null, video('v1'))).toBe('split');
  });

  it('navigates to an item of the same kind', () => {
    expect(navigatorClickAction(video('v1'), book('b1'), video('v2'))).toBe('navigate');
    expect(navigatorClickAction(book('b1'), null, book('b2'))).toBe('navigate');
  });

  it('does nothing for the item already shown', () => {
    expect(navigatorClickAction(video('v1'), null, video('v1'))).toBe('none');
    expect(navigatorClickAction(video('v1'), book('b1'), book('b1'))).toBe('none');
  });
});

describe('viewerHref', () => {
  it('builds item links with a start position and the split', () => {
    expect(viewerHref('ml-101', video('v2'), { seconds: 75.6, split: { kind: 'book', id: 'b1', page: 3, seconds: null } })).toBe(
      '/dashboard/class/ml-101/video/v2?t=75&split=book%3Ab1&sp=3'
    );
    expect(viewerHref('ml-101', book('b1'), { page: 7, extra: { 'ask-ai': 'open' } })).toBe('/dashboard/class/ml-101/book/b1?page=7&ask-ai=open');
  });

  it('drops a split that the target cannot have', () => {
    expect(viewerHref('ml-101', video('v2'), { split: { kind: 'video', id: 'v1', page: null, seconds: 10 } })).toBe('/dashboard/class/ml-101/video/v2');
    expect(viewerHref('ml-101', book('b1'), { split: { kind: 'book', id: 'b1', page: null, seconds: null } })).toBe('/dashboard/class/ml-101/book/b1');
  });
});
