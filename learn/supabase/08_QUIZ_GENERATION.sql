-- AI question generation jobs: one row per "Generate questions" request, so the editor can show
-- progress and failures. The Modal job (modal/jobs/generate_quiz_items.py) moves it from queued to
-- running to completed/failed with the service key and inserts the generated quiz_items as pending.
--
-- Safe to re-run. Requires 07_GRAPH_AUTHORING.sql.

CREATE TABLE IF NOT EXISTS public.quiz_generation_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  concept_ids TEXT[] NOT NULL CHECK (cardinality(concept_ids) BETWEEN 1 AND 40),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  inserted_count INTEGER NOT NULL DEFAULT 0 CHECK (inserted_count >= 0),
  -- { "concepts": { "<id>": { "inserted": n, "skipped": n, "error": "..." | null } }, "ignored_concept_ids": [...] }
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quiz_generation_jobs_class_created
  ON public.quiz_generation_jobs(class_id, created_at DESC);

ALTER TABLE public.quiz_generation_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Class editors can manage quiz generation jobs" ON public.quiz_generation_jobs;

CREATE POLICY "Class editors can manage quiz generation jobs"
  ON public.quiz_generation_jobs FOR ALL
  USING (public.can_edit_class(class_id))
  WITH CHECK (public.can_edit_class(class_id));

COMMENT ON TABLE public.quiz_generation_jobs IS 'Editor-requested AI question generation runs and their outcome';
