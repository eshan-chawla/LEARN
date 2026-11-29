-- Graph authoring and quizzes: instructor-editable concept-graph drafts with an atomic publish,
-- an instructor-approved multiple-choice question bank, and per-student quiz attempts.
--
-- Safe to re-run (IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS). Requires 06_LEARNER_STATE.sql.
--
-- Who can do what:
--   * class editors (owner/manager, can_edit_class) create, edit and publish drafts and manage questions;
--   * students never read drafts or the question bank directly (it holds the answers). They get
--     approved questions without answers through quiz_items_for_class() and grade an answer through
--     check_quiz_answer(), both SECURITY DEFINER and gated on class membership.

-- ---------------------------------------------------------------------------
-- concept_graph_drafts: work-in-progress graphs, editor-only, never seen by students
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.concept_graph_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  -- The published graph this draft started from (null for a graph built from scratch).
  base_graph_id UUID REFERENCES public.concept_graphs(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ai', 'import')),
  -- generating: an AI job is still writing it; failed: the job gave up (see error_message);
  -- published: it became a concept_graphs version (published_graph_id).
  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('generating', 'ready', 'failed', 'published')),
  error_message TEXT,
  spec JSONB NOT NULL DEFAULT '{"version": 1, "course": "", "defaults": {"bkt": {"pInit": 0.3, "pTransit": 0.1, "pSlip": 0.1, "pGuess": 0.2}}, "concepts": [], "edges": []}'::jsonb
    CHECK (jsonb_typeof(spec -> 'concepts') = 'array' AND jsonb_typeof(spec -> 'edges') = 'array'),
  -- AI drafts: { concepts: { <id>: { sources: [{file_name, page}] } },
  --              edges: { "<from>-><to>": { confidence, reason } }, dropped: [...] }
  provenance JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_graph_id UUID REFERENCES public.concept_graphs(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Written explicitly by the API on every save; used for optimistic concurrency.
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_concept_graph_drafts_class_id
  ON public.concept_graph_drafts(class_id);

-- ---------------------------------------------------------------------------
-- quiz_items: multiple-choice question bank, keyed by (class, concept id) so items survive
-- republishing for as long as the concept id exists in the active graph
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quiz_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL CHECK (concept_id <> ''),
  stem TEXT NOT NULL CHECK (stem <> ''),
  -- [{ "text": "...", "misconception_id": "<concept>.M<n>" | null }, ...]
  options JSONB NOT NULL CHECK (
    jsonb_typeof(options) = 'array' AND jsonb_array_length(options) BETWEEN 2 AND 6
  ),
  correct_index INTEGER NOT NULL CHECK (correct_index >= 0),
  explanation TEXT NOT NULL DEFAULT '',
  -- [{ "file_name": "...", "page": 1 }, ...]
  sources JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sources) = 'array'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  generated_by TEXT NOT NULL DEFAULT 'manual' CHECK (generated_by IN ('ai', 'manual')),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (correct_index < jsonb_array_length(options))
);

CREATE INDEX IF NOT EXISTS idx_quiz_items_class_concept
  ON public.quiz_items(class_id, concept_id)
  WHERE status = 'approved';

-- ---------------------------------------------------------------------------
-- quiz_attempts: one row per answered question
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quiz_attempts (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  class_id UUID NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  graph_id UUID NOT NULL REFERENCES public.concept_graphs(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.quiz_items(id) ON DELETE CASCADE,
  -- Client-generated id grouping the questions of one quiz session.
  session_id TEXT,
  concept_id TEXT NOT NULL,
  chosen_index INTEGER NOT NULL CHECK (chosen_index >= 0),
  correct BOOLEAN NOT NULL,
  misconception_id TEXT,
  mastery_before DOUBLE PRECISION NOT NULL,
  mastery_after DOUBLE PRECISION NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user_class_created
  ON public.quiz_attempts(user_id, class_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- learner_events.source: separates quiz evidence from tutor turns in the event log
-- ---------------------------------------------------------------------------
ALTER TABLE public.learner_events
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'tutor';
ALTER TABLE public.learner_events
  DROP CONSTRAINT IF EXISTS learner_events_source_check;
ALTER TABLE public.learner_events
  ADD CONSTRAINT learner_events_source_check CHECK (source IN ('tutor', 'quiz'));

-- ---------------------------------------------------------------------------
-- publish_concept_graph: draft -> new active concept_graphs version, in one transaction
-- ---------------------------------------------------------------------------
-- SECURITY INVOKER: runs under the caller's RLS, so only class editors can read the draft and
-- write concept_graphs. An advisory lock serializes concurrent publishes for the same class
-- (the one-active unique index would otherwise make the loser fail mid-way).
CREATE OR REPLACE FUNCTION public.publish_concept_graph(p_draft_id UUID)
RETURNS TABLE (graph_id UUID, version INTEGER)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_draft public.concept_graph_drafts%ROWTYPE;
  v_version INTEGER;
  v_graph_id UUID;
BEGIN
  SELECT * INTO v_draft FROM public.concept_graph_drafts d WHERE d.id = p_draft_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Draft not found or not permitted' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.can_edit_class(v_draft.class_id) THEN
    RAISE EXCEPTION 'Only class owners and managers can publish a concept graph' USING ERRCODE = '42501';
  END IF;
  IF v_draft.status <> 'ready' THEN
    RAISE EXCEPTION 'Only a ready draft can be published (status: %)', v_draft.status USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(v_draft.spec -> 'concepts') = 0 THEN
    RAISE EXCEPTION 'Cannot publish a graph with no concepts' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('publish_concept_graph:' || v_draft.class_id::text));

  UPDATE public.concept_graphs g SET is_active = FALSE
  WHERE g.class_id = v_draft.class_id AND g.is_active;

  SELECT COALESCE(MAX(g.version), 0) + 1 INTO v_version
  FROM public.concept_graphs g WHERE g.class_id = v_draft.class_id;

  INSERT INTO public.concept_graphs (class_id, version, spec, is_active, created_by)
  VALUES (v_draft.class_id, v_version, v_draft.spec, TRUE, auth.uid())
  RETURNING id INTO v_graph_id;

  UPDATE public.concept_graph_drafts d
  SET status = 'published', published_graph_id = v_graph_id, updated_at = NOW()
  WHERE d.id = p_draft_id;

  RETURN QUERY SELECT v_graph_id, v_version;
END;
$$;

-- ---------------------------------------------------------------------------
-- Student-facing quiz RPCs (answers never leave the database except through check_quiz_answer)
-- ---------------------------------------------------------------------------
-- Approved questions for a class, optionally limited to some concepts. Options come back as plain
-- strings: no correct index, no explanation, and no misconception tags (they would reveal which
-- options are wrong).
CREATE OR REPLACE FUNCTION public.quiz_items_for_class(p_class_id UUID, p_concept_ids TEXT[] DEFAULT NULL)
RETURNS TABLE (id UUID, concept_id TEXT, stem TEXT, options JSONB)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.can_view_class(p_class_id) THEN
    RAISE EXCEPTION 'Not a member of this class' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    q.id,
    q.concept_id,
    q.stem,
    (SELECT jsonb_agg(o.value ->> 'text' ORDER BY o.ordinality)
       FROM jsonb_array_elements(q.options) WITH ORDINALITY AS o(value, ordinality))
  FROM public.quiz_items q
  WHERE q.class_id = p_class_id
    AND q.status = 'approved'
    AND (p_concept_ids IS NULL OR q.concept_id = ANY (p_concept_ids))
  ORDER BY q.concept_id, q.created_at;
END;
$$;

-- Grades one answer. Read-only: the caller (the quiz API route) records the attempt and updates
-- the learner state. tested_misconception_ids lists the misconceptions the item's wrong options
-- are tagged with, so a correct answer can count as passing that misconception's probe.
CREATE OR REPLACE FUNCTION public.check_quiz_answer(p_item_id UUID, p_chosen INTEGER)
RETURNS TABLE (
  concept_id TEXT,
  correct BOOLEAN,
  correct_index INTEGER,
  explanation TEXT,
  sources JSONB,
  chosen_misconception_id TEXT,
  tested_misconception_ids TEXT[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.quiz_items%ROWTYPE;
BEGIN
  SELECT * INTO v_item FROM public.quiz_items q WHERE q.id = p_item_id AND q.status = 'approved';
  IF NOT FOUND OR NOT public.can_view_class(v_item.class_id) THEN
    RAISE EXCEPTION 'Question not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_chosen IS NULL OR p_chosen < 0 OR p_chosen >= jsonb_array_length(v_item.options) THEN
    RAISE EXCEPTION 'Answer index out of range' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    v_item.concept_id,
    p_chosen = v_item.correct_index,
    v_item.correct_index,
    v_item.explanation,
    v_item.sources,
    NULLIF(v_item.options -> p_chosen ->> 'misconception_id', ''),
    COALESCE(
      (SELECT array_agg(DISTINCT o.value ->> 'misconception_id')
         FROM jsonb_array_elements(v_item.options) AS o(value)
        WHERE COALESCE(o.value ->> 'misconception_id', '') <> ''),
      ARRAY[]::TEXT[]
    );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_concept_graph(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quiz_items_for_class(UUID, TEXT[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.check_quiz_answer(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_concept_graph(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.quiz_items_for_class(UUID, TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.check_quiz_answer(UUID, INTEGER) TO authenticated;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
ALTER TABLE public.concept_graph_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Class editors can manage concept graph drafts" ON public.concept_graph_drafts;
DROP POLICY IF EXISTS "Class editors can manage quiz items" ON public.quiz_items;
DROP POLICY IF EXISTS "Students can view their own quiz attempts" ON public.quiz_attempts;
DROP POLICY IF EXISTS "Students can record their own quiz attempts" ON public.quiz_attempts;
DROP POLICY IF EXISTS "Class editors can view quiz attempts" ON public.quiz_attempts;

CREATE POLICY "Class editors can manage concept graph drafts"
  ON public.concept_graph_drafts FOR ALL
  USING (public.can_edit_class(class_id))
  WITH CHECK (public.can_edit_class(class_id));

-- No student SELECT policy: the bank holds the answers. Students use the RPCs above.
CREATE POLICY "Class editors can manage quiz items"
  ON public.quiz_items FOR ALL
  USING (public.can_edit_class(class_id))
  WITH CHECK (public.can_edit_class(class_id));

CREATE POLICY "Students can view their own quiz attempts"
  ON public.quiz_attempts FOR SELECT
  USING (user_id = auth.uid() AND public.can_view_class(class_id));

-- Append-only, like learner_events.
CREATE POLICY "Students can record their own quiz attempts"
  ON public.quiz_attempts FOR INSERT
  WITH CHECK (user_id = auth.uid() AND public.can_view_class(class_id));

CREATE POLICY "Class editors can view quiz attempts"
  ON public.quiz_attempts FOR SELECT
  USING (public.can_edit_class(class_id));

COMMENT ON TABLE public.concept_graph_drafts IS 'Editor-only work-in-progress concept graphs (manual, imported, or AI-drafted)';
COMMENT ON TABLE public.quiz_items IS 'Multiple-choice question bank per class and concept; students only see approved items via RPC';
COMMENT ON TABLE public.quiz_attempts IS 'Append-only quiz answers with the mastery before and after';
