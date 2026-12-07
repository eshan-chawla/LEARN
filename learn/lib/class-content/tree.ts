/**
 * A class's content as a navigable tree: sections in order, each holding its PDFs and videos mixed
 * in display order, then an Unassigned group. Shared by the viewer's content navigator and the
 * Ask AI panel's module scope. Pure functions only.
 */
import {
  compareContent,
  matchesFilter,
  normalizeSections,
  type ContentEntry,
  type ContentFilter,
  type ContentKind,
} from '@/lib/class-content/order';

export interface TreeSectionRow {
  id: string;
  title: string;
  position: number;
}

export interface TreeBookRow {
  id: string;
  title: string;
  section_id: string | null;
  position: number;
  uploaded_at: string;
  processing_status: string;
}

export interface TreeVideoRow extends TreeBookRow {
  duration: number | null;
}

export interface ContentTreeItem extends ContentEntry {
  title: string;
  status: string;
  /** Seconds; videos only. */
  duration: number | null;
}

export interface ContentTreeSection {
  /** null = Unassigned. */
  id: string | null;
  title: string;
  items: ContentTreeItem[];
}

export interface ContentTree {
  /** Sections in order, then Unassigned (only when it has items). */
  sections: ContentTreeSection[];
}

export interface FilteredTreeSection extends ContentTreeSection {
  /** Items in the section before filtering. */
  totalCount: number;
}

export interface PdfSourceMeta {
  title: string;
  moduleTitle: string | null;
}

export const UNASSIGNED_TITLE = 'Unassigned';

export const FILTER_OPTIONS: Array<{ value: ContentFilter; label: string }> = [
  { value: 'all', label: 'Both' },
  { value: 'resources', label: 'Resources' },
  { value: 'videos', label: 'Videos' },
];

export function compareSections(a: TreeSectionRow, b: TreeSectionRow) {
  return a.position - b.position || a.title.localeCompare(b.title);
}

export function buildContentTree(sections: TreeSectionRow[], books: TreeBookRow[], videos: TreeVideoRow[]): ContentTree {
  const orderedSections = [...sections].sort(compareSections);
  const items = normalizeSections<ContentTreeItem>(
    [
      ...books.map((book) => ({
        kind: 'book' as const,
        id: book.id,
        sectionId: book.section_id,
        position: book.position,
        uploadedAt: book.uploaded_at,
        title: book.title,
        status: book.processing_status,
        duration: null,
      })),
      ...videos.map((video) => ({
        kind: 'video' as const,
        id: video.id,
        sectionId: video.section_id,
        position: video.position,
        uploadedAt: video.uploaded_at,
        title: video.title,
        status: video.processing_status,
        duration: video.duration,
      })),
    ],
    orderedSections.map((section) => section.id)
  ).sort(compareContent);

  const bySection = new Map<string | null, ContentTreeItem[]>();
  for (const item of items) {
    const list = bySection.get(item.sectionId);
    if (list) list.push(item);
    else bySection.set(item.sectionId, [item]);
  }

  const tree: ContentTreeSection[] = orderedSections.map((section) => ({
    id: section.id,
    title: section.title,
    items: bySection.get(section.id) ?? [],
  }));
  const unassigned = bySection.get(null) ?? [];
  if (unassigned.length > 0) tree.push({ id: null, title: UNASSIGNED_TITLE, items: unassigned });

  return { sections: tree };
}

/** Lowercased, accents removed, whitespace collapsed; for forgiving title search. */
export function normalizeSearchText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every word of the query must appear somewhere in the title. */
export function matchesQuery(title: string, query: string) {
  const words = normalizeSearchText(query).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const haystack = normalizeSearchText(title);
  return words.every((word) => haystack.includes(word));
}

/**
 * Applies the kind filter and title search. With no filter or search every section is kept (even
 * empty ones); otherwise only sections with at least one match are kept.
 */
export function filterContentTree(tree: ContentTree, filter: ContentFilter, query = ''): FilteredTreeSection[] {
  const narrowing = filter !== 'all' || normalizeSearchText(query) !== '';
  return tree.sections
    .map((section) => ({
      ...section,
      totalCount: section.items.length,
      items: section.items.filter((item) => matchesFilter(item.kind, filter) && matchesQuery(item.title, query)),
    }))
    .filter((section) => !narrowing || section.items.length > 0);
}

export function countByFilter(tree: ContentTree): Record<ContentFilter, number> {
  let resources = 0;
  let videos = 0;
  for (const section of tree.sections) {
    for (const item of section.items) {
      if (item.kind === 'book') resources += 1;
      else videos += 1;
    }
  }
  return { all: resources + videos, resources, videos };
}

export function findTreeItem(tree: ContentTree, kind: ContentKind, id: string) {
  for (const section of tree.sections) {
    const item = section.items.find((candidate) => candidate.kind === kind && candidate.id === id);
    if (item) return { item, section };
  }
  return null;
}

/** PDFs in the same section as a book, for Ask AI's module scope. Empty when it is Unassigned. */
export function moduleBookIds(tree: ContentTree, bookId: string): string[] {
  const found = findTreeItem(tree, 'book', bookId);
  if (!found || found.section.id === null) return [];
  return found.section.items.filter((item) => item.kind === 'book').map((item) => item.id);
}

/** Title and module label for every PDF, so Ask AI can label its citations. */
export function pdfSourceMeta(tree: ContentTree): Record<string, PdfSourceMeta> {
  const meta: Record<string, PdfSourceMeta> = {};
  for (const section of tree.sections) {
    for (const item of section.items) {
      if (item.kind === 'book') meta[item.id] = { title: item.title, moduleTitle: section.title };
    }
  }
  return meta;
}
