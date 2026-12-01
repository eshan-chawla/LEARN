-- ============================================================================
-- 09: Videos in sections
-- ============================================================================
-- The class page's Content tab shows PDFs (books) and videos (recordings) together, grouped by the
-- class's sections. Recordings get the same `section_id` + `position` columns books already have;
-- inside a section, positions are shared by both tables so PDFs and videos can be interleaved.
--
-- Existing videos start Unassigned, placed after the class's unassigned PDFs, oldest first.
-- RLS is unchanged: editors (owner/manager) can already update recordings, members can read them.
-- Safe to re-run.
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'recordings' AND column_name = 'position'
  ) THEN
    ALTER TABLE public.recordings ADD COLUMN position INTEGER NOT NULL DEFAULT 0;

    -- One-time backfill, only when the column is first added.
    WITH base AS (
      SELECT c.id AS class_id, COALESCE(MAX(b.position) + 1, 0) AS start_at
      FROM public.classes c
      LEFT JOIN public.books b ON b.class_id = c.id AND b.section_id IS NULL
      GROUP BY c.id
    ),
    ranked AS (
      SELECT r.id,
             base.start_at + ROW_NUMBER() OVER (PARTITION BY r.class_id ORDER BY r.uploaded_at, r.id) - 1 AS pos
      FROM public.recordings r
      JOIN base ON base.class_id = r.class_id
    )
    UPDATE public.recordings r
    SET position = ranked.pos
    FROM ranked
    WHERE ranked.id = r.id;
  END IF;
END $$;

ALTER TABLE public.recordings
  ADD COLUMN IF NOT EXISTS section_id UUID REFERENCES public.book_sections(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_recordings_section_id ON public.recordings(section_id);
CREATE INDEX IF NOT EXISTS idx_recordings_section_id_position ON public.recordings(section_id, position);

COMMENT ON COLUMN public.recordings.section_id IS 'Section the video belongs to (NULL = Unassigned); shared with books';
COMMENT ON COLUMN public.recordings.position IS 'Display order inside the section; shared with books.position so PDFs and videos interleave';
COMMENT ON TABLE public.book_sections IS 'Ordered sections inside a class that group books (PDFs) and recordings (videos)';
