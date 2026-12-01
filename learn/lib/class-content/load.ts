import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Recordings gained `section_id` + `position` in supabase/09_RECORDINGS_IN_SECTIONS.sql. Until that
 * migration is applied, selecting them fails; callers then get every video as Unassigned (after the
 * PDFs) and `placementReady: false`, so the UI can disable moving videos instead of breaking.
 */
export const UNPLACED_VIDEO_POSITION = 1_000_000;

const PLACEMENT_COLUMNS = 'section_id, position';

export function isMissingPlacementColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42703' || error.code === 'PGRST204') return true;
  const message = error.message ?? '';
  return /section_id|position/.test(message) && /does not exist|could not find/i.test(message);
}

export type WithPlacement<T> = T & { section_id: string | null; position: number };

export async function loadRecordingsWithPlacement<T extends object>(
  client: SupabaseClient,
  classId: string,
  baseColumns: string
): Promise<{ rows: WithPlacement<T>[]; placementReady: boolean }> {
  const placed = await client.from('recordings').select(`${baseColumns}, ${PLACEMENT_COLUMNS}`).eq('class_id', classId);
  if (!placed.error) {
    const rows = (placed.data ?? []) as unknown as WithPlacement<T>[];
    return { rows: rows.map((row) => ({ ...row, section_id: row.section_id ?? null, position: row.position ?? 0 })), placementReady: true };
  }
  if (!isMissingPlacementColumn(placed.error)) throw placed.error;

  const legacy = await client.from('recordings').select(baseColumns).eq('class_id', classId);
  if (legacy.error) throw legacy.error;
  const rows = (legacy.data ?? []) as unknown as T[];
  return {
    rows: rows.map((row) => ({ ...row, section_id: null, position: UNPLACED_VIDEO_POSITION })),
    placementReady: false,
  };
}
