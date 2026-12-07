import { describe, expect, it } from 'vitest';
import { codeVersion } from '@/eval/io';

describe('codeVersion', () => {
  it('names the checked-out commit', () => {
    const version = codeVersion();
    expect(version).not.toBeNull();
    expect(version!.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(typeof version!.dirty).toBe('boolean');
  });
});
