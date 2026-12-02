-- ============================================================================
-- 10: Per-option quiz feedback
-- ============================================================================
-- Every option of a quiz question can carry its own explanation, shown after the student answers:
-- why a wrong option is wrong (or which misconception it reflects), and why the right one is right.
-- It lives in the existing quiz_items.options JSONB, so no column changes:
--   [{ "text": "...", "misconception_id": "<concept>.M<n>" | null, "feedback": "..." | null }, ...]
--
-- check_quiz_answer() gains one column, option_feedback (a JSON array aligned with the options), so
-- the quiz can explain the student's choice and every other option once the answer is revealed.
-- Students still never read quiz_items directly, and quiz_items_for_class() still returns only the
-- option texts, so nothing about the answer leaks before submitting.
--
-- Requires 07_GRAPH_AUTHORING.sql. Safe to re-run.
-- ============================================================================

-- The return type changes, so the function has to be dropped and created again.
DROP FUNCTION IF EXISTS public.check_quiz_answer(UUID, INTEGER);

CREATE FUNCTION public.check_quiz_answer(p_item_id UUID, p_chosen INTEGER)
RETURNS TABLE (
  concept_id TEXT,
  correct BOOLEAN,
  correct_index INTEGER,
  explanation TEXT,
  sources JSONB,
  chosen_misconception_id TEXT,
  tested_misconception_ids TEXT[],
  option_feedback JSONB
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
    ),
    (SELECT jsonb_agg(to_jsonb(NULLIF(btrim(COALESCE(o.value ->> 'feedback', '')), '')) ORDER BY o.ordinality)
       FROM jsonb_array_elements(v_item.options) WITH ORDINALITY AS o(value, ordinality));
END;
$$;

REVOKE ALL ON FUNCTION public.check_quiz_answer(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_quiz_answer(UUID, INTEGER) TO authenticated;

COMMENT ON COLUMN public.quiz_items.options IS
  '[{text, misconception_id, feedback}]: feedback explains that option and is shown only after answering';
