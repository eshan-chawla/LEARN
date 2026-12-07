import { describe, expect, it } from 'vitest';
import { parsePageParam, parseTimestampParam } from '@/lib/viewer/timestamp';

describe('parseTimestampParam', () => {
  it('reads plain seconds', () => {
    expect(parseTimestampParam('95')).toBe(95);
    expect(parseTimestampParam(' 12.5 ')).toBe(12.5);
  });

  it('reads h/m/s units in any combination', () => {
    expect(parseTimestampParam('1h2m3s')).toBe(3723);
    expect(parseTimestampParam('4M10S')).toBe(250);
    expect(parseTimestampParam('30s')).toBe(30);
  });

  it('returns null for empty or unreadable values', () => {
    expect(parseTimestampParam(null)).toBeNull();
    expect(parseTimestampParam('')).toBeNull();
    expect(parseTimestampParam('soon')).toBeNull();
  });
});

describe('parsePageParam', () => {
  it('accepts positive integers only', () => {
    expect(parsePageParam('3')).toBe(3);
    expect(parsePageParam('0')).toBeNull();
    expect(parsePageParam('-2')).toBeNull();
    expect(parsePageParam('2.5')).toBeNull();
    expect(parsePageParam(null)).toBeNull();
  });
});
