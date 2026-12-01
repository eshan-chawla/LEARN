import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { isMissingPlacementColumn, loadRecordingsWithPlacement, UNPLACED_VIDEO_POSITION } from '@/lib/class-content/load';

type Result = { data: unknown[] | null; error: { code?: string; message: string } | null };

function fakeClient(respond: (columns: string) => Result) {
  const calls: string[] = [];
  const client = {
    from(table: string) {
      expect(table).toBe('recordings');
      return {
        select(columns: string) {
          calls.push(columns);
          return { eq: async (column: string, value: string) => (expect([column, value]).toEqual(['class_id', 'c1']), respond(columns)) };
        },
      };
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe('loadRecordingsWithPlacement', () => {
  it('returns placed rows when migration 09 is applied', async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ id: 'r1', section_id: 's1', position: 2 }, { id: 'r2', section_id: null, position: null }], error: null }));
    const result = await loadRecordingsWithPlacement<{ id: string }>(client, 'c1', 'id');
    expect(calls).toEqual(['id, section_id, position']);
    expect(result).toEqual({
      placementReady: true,
      rows: [
        { id: 'r1', section_id: 's1', position: 2 },
        { id: 'r2', section_id: null, position: 0 },
      ],
    });
  });

  it('falls back to Unassigned videos when the columns are missing', async () => {
    const { client, calls } = fakeClient((columns) =>
      columns.includes('section_id')
        ? { data: null, error: { code: '42703', message: 'column recordings.section_id does not exist' } }
        : { data: [{ id: 'r1' }], error: null }
    );
    const result = await loadRecordingsWithPlacement<{ id: string }>(client, 'c1', 'id');
    expect(calls).toEqual(['id, section_id, position', 'id']);
    expect(result).toEqual({ placementReady: false, rows: [{ id: 'r1', section_id: null, position: UNPLACED_VIDEO_POSITION }] });
  });

  it('rethrows other errors', async () => {
    const { client } = fakeClient(() => ({ data: null, error: { code: '42501', message: 'permission denied' } }));
    await expect(loadRecordingsWithPlacement(client, 'c1', 'id')).rejects.toMatchObject({ code: '42501' });
  });
});

describe('isMissingPlacementColumn', () => {
  it('recognises missing-column errors only', () => {
    expect(isMissingPlacementColumn({ code: '42703' })).toBe(true);
    expect(isMissingPlacementColumn({ message: "Could not find the 'position' column of 'recordings' in the schema cache" })).toBe(true);
    expect(isMissingPlacementColumn({ code: '42501', message: 'permission denied for table recordings' })).toBe(false);
    expect(isMissingPlacementColumn(null)).toBe(false);
  });
});
