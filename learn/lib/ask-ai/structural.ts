import { loadRecordingsWithPlacement } from '@/lib/class-content/load';
import { compareContent, type ContentEntry } from '@/lib/class-content/order';
import { createSupabaseClient } from '@/lib/supabase';

type ProcessingStatus = 'pending' | 'processing' | 'completed' | 'failed';

interface BookRow {
  id: string;
  title: string;
  section_id: string | null;
  file_size: number | null;
  processing_status: ProcessingStatus;
  position: number;
  uploaded_at: string;
}

interface RecordingRow {
  id: string;
  title: string;
  duration: number | null;
  processing_status: ProcessingStatus;
  uploaded_at: string;
}

interface SectionRow {
  id: string;
  title: string;
  position: number;
}

interface StructuralSource {
  pageNumber: null;
  excerpt: string;
  score: number;
  sourceId: string;
  contentType: 'structural';
  title: string;
  startSeconds: null;
  endSeconds: null;
}

function formatDuration(totalSeconds: number | null) {
  if (!totalSeconds || totalSeconds < 0) return '0 minutes';

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (hours > 0) parts.push(`${hours} hour${hours === 1 ? '' : 's'}`);
  if (minutes > 0) parts.push(`${minutes} minute${minutes === 1 ? '' : 's'}`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds} second${seconds === 1 ? '' : 's'}`);
  return parts.join(' ');
}

function countByStatus(rows: Array<{ processing_status: ProcessingStatus }>) {
  return rows.reduce<Record<ProcessingStatus, number>>(
    (counts, row) => ({
      ...counts,
      [row.processing_status]: counts[row.processing_status] + 1,
    }),
    {
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
    }
  );
}

function formatStatusCounts(counts: Record<ProcessingStatus, number>) {
  return [
    `${counts.completed} completed`,
    `${counts.processing} processing`,
    `${counts.pending} pending`,
    `${counts.failed} failed`,
  ].join(', ');
}

export async function buildClassStructuralContext(accessToken: string, classId: string) {
  const supabase = createSupabaseClient(accessToken);

  const [classResult, sectionsResult, booksResult, recordingsResult] = await Promise.all([
    supabase
      .from('classes')
      .select('id,name,created_at')
      .eq('id', classId)
      .maybeSingle(),
    supabase
      .from('book_sections')
      .select('id,title,position')
      .eq('class_id', classId)
      .order('position', { ascending: true }),
    supabase
      .from('books')
      .select('id,title,section_id,file_size,processing_status,position,uploaded_at')
      .eq('class_id', classId)
      .order('position', { ascending: true }),
    loadRecordingsWithPlacement<RecordingRow>(supabase, classId, 'id,title,duration,processing_status,uploaded_at'),
  ]);

  if (classResult.error) throw classResult.error;
  if (sectionsResult.error) throw sectionsResult.error;
  if (booksResult.error) throw booksResult.error;

  if (!classResult.data) {
    return {
      context: '',
      detail: 'Supabase class database lookup returned no class row, so no class structure context was added.',
      sources: [] as StructuralSource[],
    };
  }

  const sections = (sectionsResult.data || []) as SectionRow[];
  const books = (booksResult.data || []) as BookRow[];
  const recordings = [...recordingsResult.rows].sort((left, right) => Date.parse(right.uploaded_at) - Date.parse(left.uploaded_at));
  const bookStatusCounts = countByStatus(books);
  const recordingStatusCounts = countByStatus(recordings);
  const knownDurationRecordings = recordings.filter((recording) => typeof recording.duration === 'number');
  const totalRecordingSeconds = knownDurationRecordings.reduce(
    (total, recording) => total + (recording.duration || 0),
    0
  );
  const totalBookBytes = books.reduce((total, book) => total + (book.file_size || 0), 0);

  // Sections hold PDFs and videos in one shared order (videos joined sections in migration 09).
  const sectionIds = new Set(sections.map((section) => section.id));
  const titleByKey = new Map<string, string>();
  const contentEntries: ContentEntry[] = [
    ...books.map((book) => {
      titleByKey.set(`book:${book.id}`, book.title);
      const sectionId = book.section_id && sectionIds.has(book.section_id) ? book.section_id : null;
      return { kind: 'book' as const, id: book.id, sectionId, position: book.position, uploadedAt: book.uploaded_at };
    }),
    ...recordings.map((recording) => {
      titleByKey.set(`video:${recording.id}`, recording.title);
      const sectionId = recording.section_id && sectionIds.has(recording.section_id) ? recording.section_id : null;
      return { kind: 'video' as const, id: recording.id, sectionId, position: recording.position, uploadedAt: recording.uploaded_at };
    }),
  ];
  const describeSection = (title: string, sectionId: string | null) => {
    const items = contentEntries.filter((entry) => entry.sectionId === sectionId).sort(compareContent);
    const pdfCount = items.filter((entry) => entry.kind === 'book').length;
    const videoCount = items.length - pdfCount;
    const listed = items.map((entry) => `${titleByKey.get(`${entry.kind}:${entry.id}`)} [${entry.kind === 'book' ? 'PDF' : 'video'}]`);
    return `${title}: ${pdfCount} book${pdfCount === 1 ? '' : 's'}, ${videoCount} video${videoCount === 1 ? '' : 's'}${
      listed.length > 0 ? ` (in order: ${listed.join(', ')})` : ''
    }`;
  };
  const contentBySection = sections.map((section) => describeSection(section.title, section.id));
  if (contentEntries.some((entry) => entry.sectionId === null)) {
    contentBySection.push(describeSection('Unassigned', null));
  }

  const recordingLines = recordings.map((recording) =>
    `${recording.title}: ${formatDuration(recording.duration)}; status ${recording.processing_status}; uploaded ${recording.uploaded_at}`
  );
  const bookLines = books.map((book) =>
    `${book.title}: status ${book.processing_status}; file size ${book.file_size || 0} bytes; uploaded ${book.uploaded_at}`
  );

  const context = [
    `Class data snapshot for: ${classResult.data.name}`,
    `Class created at: ${classResult.data.created_at}`,
    '',
    `Total books: ${books.length}`,
    `Book processing statuses: ${formatStatusCounts(bookStatusCounts)}`,
    `Total uploaded book file size: ${totalBookBytes} bytes`,
    `Sections: ${sections.length}`,
    contentBySection.length > 0
      ? `Content by section (books are PDFs; videos are recordings):\n${contentBySection.join('\n')}`
      : 'Content by section: none',
    bookLines.length > 0 ? `Book list:\n${bookLines.join('\n')}` : 'Book list: none',
    '',
    `Total videos / lectures / recordings: ${recordings.length}`,
    `Recording processing statuses: ${formatStatusCounts(recordingStatusCounts)}`,
    `Total known recording duration: ${formatDuration(totalRecordingSeconds)} (${totalRecordingSeconds} seconds)`,
    `Recordings with known duration: ${knownDurationRecordings.length}`,
    recordingLines.length > 0 ? `Recording list:\n${recordingLines.join('\n')}` : 'Recording list: none',
  ].join('\n');
  const detail = [
    'Used the Supabase class database context builder.',
    'Queried tables: classes (id, name, created_at), book_sections (id, title, position), books (title, section, file size, processing status, position, upload date), and recordings (title, section, duration, processing status, position, upload date).',
    `Model received: class "${classResult.data.name}", ${books.length} book${books.length === 1 ? '' : 's'} across ${sections.length} section${sections.length === 1 ? '' : 's'}, book statuses (${formatStatusCounts(bookStatusCounts)}), ${recordings.length} recording${recordings.length === 1 ? '' : 's'}, recording statuses (${formatStatusCounts(recordingStatusCounts)}), and ${formatDuration(totalRecordingSeconds)} of known recording duration.`,
  ].join(' ');

  return {
    context,
    detail,
    sources: [
      {
        pageNumber: null,
        excerpt: [
          `${books.length} books`,
          `${recordings.length} recordings`,
          `${sections.length} sections`,
          `${formatDuration(totalRecordingSeconds)} total known recording duration`,
        ].join('; '),
        score: 1,
        sourceId: `class-structure:${classId}`,
        contentType: 'structural' as const,
        title: 'Class structure data',
        startSeconds: null,
        endSeconds: null,
      },
    ],
  };
}
