/**
 * Ordering for a class's Content tab. A section holds one ordered list that mixes PDFs (books) and
 * videos (recordings); both tables store `section_id` + `position`, and positions are shared across
 * the two tables inside a section. Pure functions only, so the move logic is testable.
 */
export type ContentKind = 'book' | 'video';
export type ContentFilter = 'all' | 'resources' | 'videos';
export type DropPlacement = 'before' | 'after' | 'inside';

export interface ContentEntry {
  kind: ContentKind;
  id: string;
  /** null = Unassigned. */
  sectionId: string | null;
  position: number;
  uploadedAt: string;
}

export interface ContentRef {
  kind: ContentKind;
  id: string;
}

export interface PlacementUpdate extends ContentRef {
  sectionId: string | null;
  position: number;
}

export const CONTENT_FILTERS: ContentFilter[] = ['all', 'resources', 'videos'];

export function contentKey(ref: ContentRef): string {
  return `${ref.kind}:${ref.id}`;
}

export function matchesFilter(kind: ContentKind, filter: ContentFilter): boolean {
  if (filter === 'resources') return kind === 'book';
  if (filter === 'videos') return kind === 'video';
  return true;
}

export function isContentFilter(value: unknown): value is ContentFilter {
  return typeof value === 'string' && (CONTENT_FILTERS as string[]).includes(value);
}

function uploadedTime(entry: ContentEntry) {
  const time = Date.parse(entry.uploadedAt);
  return Number.isFinite(time) ? time : 0;
}

/** Position first; ties (e.g. before anyone reorders) fall back to upload time, then PDFs first. */
export function compareContent(a: ContentEntry, b: ContentEntry): number {
  return (
    a.position - b.position ||
    uploadedTime(a) - uploadedTime(b) ||
    (a.kind === b.kind ? 0 : a.kind === 'book' ? -1 : 1) ||
    a.id.localeCompare(b.id)
  );
}

export function sectionEntries<T extends ContentEntry>(entries: T[], sectionId: string | null): T[] {
  return entries.filter((entry) => entry.sectionId === sectionId).sort(compareContent);
}

/** Position for content appended to the end of a section (max + 1, so gaps never cause a collision). */
export function nextPosition(entries: ContentEntry[], sectionId: string | null): number {
  return entries.reduce((next, entry) => (entry.sectionId === sectionId ? Math.max(next, entry.position + 1) : next), 0);
}

/**
 * Items pointing at a section that isn't in this class (deleted mid-session, or bad data) are shown
 * and moved as Unassigned instead of disappearing.
 */
export function normalizeSections<T extends ContentEntry>(entries: T[], knownSectionIds: Iterable<string>): T[] {
  const known = new Set(knownSectionIds);
  return entries.map((entry) => (entry.sectionId !== null && !known.has(entry.sectionId) ? { ...entry, sectionId: null } : entry));
}

/**
 * Moves one item before/after another item, or to the end of a section ('inside'), and returns the
 * rows whose section or position changed. Positions are computed over the section's full list, so
 * a move made while the view is filtered keeps hidden items in their relative order.
 */
export function planContentMove(
  entries: ContentEntry[],
  move: { dragged: ContentRef; targetSectionId: string | null; targetKey?: string | null; placement: DropPlacement }
): PlacementUpdate[] {
  const draggedKey = contentKey(move.dragged);
  const dragged = entries.find((entry) => contentKey(entry) === draggedKey);
  if (!dragged || move.targetKey === draggedKey) return [];

  const sourceSectionId = dragged.sectionId;
  const source = sectionEntries(entries, sourceSectionId).filter((entry) => contentKey(entry) !== draggedKey);
  const sameSection = sourceSectionId === move.targetSectionId;
  const targetBase = sameSection ? source : sectionEntries(entries, move.targetSectionId);

  let insertIndex = move.targetKey ? targetBase.findIndex((entry) => contentKey(entry) === move.targetKey) : -1;
  if (insertIndex < 0) insertIndex = targetBase.length;
  else if (move.placement === 'after') insertIndex += 1;

  const target = [...targetBase];
  target.splice(insertIndex, 0, dragged);

  const updates: PlacementUpdate[] = [];
  const record = (entry: ContentEntry, sectionId: string | null, position: number) => {
    if (entry.sectionId === sectionId && entry.position === position) return;
    updates.push({ kind: entry.kind, id: entry.id, sectionId, position });
  };
  if (!sameSection) source.forEach((entry, index) => record(entry, sourceSectionId, index));
  target.forEach((entry, index) => record(entry, move.targetSectionId, index));
  return updates;
}

/** Applies placement updates of one kind to rows that use the DB column names. */
export function applyPlacements<T extends { id: string; section_id: string | null; position: number }>(
  rows: T[],
  updates: PlacementUpdate[],
  kind: ContentKind
): T[] {
  const byId = new Map(updates.filter((update) => update.kind === kind).map((update) => [update.id, update]));
  if (byId.size === 0) return rows;
  return rows.map((row) => {
    const update = byId.get(row.id);
    return update ? { ...row, section_id: update.sectionId, position: update.position } : row;
  });
}
