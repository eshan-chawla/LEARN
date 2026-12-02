from __future__ import annotations

import json

import pytest

from fakes import FakeSupabase, ScriptedComplete, fixed_now
from jobs.generate_quiz_items import run_generation
from lib.quiz_generation import (
    MAX_FEEDBACK_CHARS,
    build_quiz_prompt,
    normalize_stem,
    search_query,
    validate_quiz_item,
    validate_quiz_items,
)

CONCEPT = {
    "id": "chain_rule",
    "name": "Chain rule",
    "description": "Derivative of a composition.",
    "keywords": ["chain rule", "composition"],
    "misconceptions": [{"id": "chain_rule.M1", "description": "Adds derivatives", "probe": "?"}],
}
EXCERPTS = [
    {"text": "The chain rule multiplies derivatives.", "fileName": "l2.pdf", "title": "Lecture 2", "pageNumber": 3},
    {"text": "Backprop is repeated chain rule.", "fileName": "l2.pdf", "title": "Lecture 2", "pageNumber": 4},
]


def item(**overrides):
    base = {
        "stem": "What is d/dx of sin(x^2)?",
        "options": [
            {"text": "2x cos(x^2)", "misconception_id": None},
            {"text": "cos(x^2) + 2x", "misconception_id": "chain_rule.M1", "feedback": "  Adding the derivatives\n treats the\tcomposition like a sum. "},
            {"text": "cos(2x)", "misconception_id": None},
            {"text": "2x sin(x^2)", "misconception_id": None},
        ],
        "correct_index": 0,
        "explanation": "Multiply the outer derivative by the inner one.",
        "source_refs": [1, 1, 2],
    }
    base.update(overrides)
    return base


# --- Validation -----------------------------------------------------------------------------


def test_valid_item_is_normalized_with_deduped_sources():
    valid, reason = validate_quiz_item(item(), CONCEPT, EXCERPTS)
    assert reason is None
    assert valid == {
        "stem": "What is d/dx of sin(x^2)?",
        "options": [
            {"text": "2x cos(x^2)", "misconception_id": None, "feedback": None},
            {
                "text": "cos(x^2) + 2x",
                "misconception_id": "chain_rule.M1",
                "feedback": "Adding the derivatives treats the composition like a sum.",
            },
            {"text": "cos(2x)", "misconception_id": None, "feedback": None},
            {"text": "2x sin(x^2)", "misconception_id": None, "feedback": None},
        ],
        "correct_index": 0,
        "explanation": "Multiply the outer derivative by the inner one.",
        "sources": [{"file_name": "l2.pdf", "title": "Lecture 2", "page": 3}, {"file_name": "l2.pdf", "title": "Lecture 2", "page": 4}],
    }


@pytest.mark.parametrize(
    "overrides, reason",
    [
        ({"stem": "  "}, "empty stem"),
        ({"stem": "x" * 1001}, "stem too long"),
        ({"options": [{"text": "a"}, {"text": "b"}, {"text": "c"}]}, "needs exactly 4 options"),
        ({"options": "abcd"}, "needs exactly 4 options"),
        ({"options": [{"text": "a"}, {"text": ""}, {"text": "c"}, {"text": "d"}]}, "empty option"),
        ({"options": [{"text": "Same."}, {"text": "same"}, {"text": "c"}, {"text": "d"}]}, "duplicate options"),
        ({"options": [{"text": "a"}, 5, {"text": "c"}, {"text": "d"}]}, "malformed option"),
        ({"correct_index": 4}, "correct_index out of range"),
        ({"correct_index": -1}, "correct_index out of range"),
        ({"correct_index": True}, "correct_index out of range"),
        ({"correct_index": None}, "correct_index out of range"),
        ("not a dict", "not an object"),
    ],
)
def test_invalid_items_are_rejected_with_a_reason(overrides, reason):
    raw = overrides if isinstance(overrides, str) else item(**overrides)
    valid, why = validate_quiz_item(raw, CONCEPT, EXCERPTS)
    assert valid is None and why == reason


def test_correct_option_never_carries_a_misconception_and_unknown_ids_are_cleared():
    options = [
        {"text": "right", "misconception_id": "chain_rule.M1"},
        {"text": "wrong", "misconception_id": "other_concept.M1"},
        "plain string option",
        {"text": "also wrong", "misconception_id": "chain_rule.M1"},
    ]
    valid, _ = validate_quiz_item(item(options=options, correct_index="0", source_refs=[0, 3, "x", 2]), CONCEPT, EXCERPTS)
    assert [o["misconception_id"] for o in valid["options"]] == [None, None, None, "chain_rule.M1"]
    assert valid["options"][2]["text"] == "plain string option"
    assert valid["sources"] == [{"file_name": "l2.pdf", "title": "Lecture 2", "page": 4}]


def test_validate_quiz_items_caps_and_counts_rejections():
    valid, rejected = validate_quiz_items([item(), item(stem=""), item(stem="Q2?"), item(stem="Q3?")], CONCEPT, EXCERPTS, limit=2)
    assert [v["stem"] for v in valid] == ["What is d/dx of sin(x^2)?", "Q2?"]
    assert rejected == 1


def test_normalize_stem_and_search_query():
    assert normalize_stem("What is  the Chain-Rule?") == normalize_stem("what is the chain rule")
    assert search_query(CONCEPT) == "Chain rule. chain rule, composition"
    assert search_query({"id": "x", "name": "X"}) == "X"


def test_prompt_includes_misconceptions_excerpts_and_existing_stems():
    prompt = build_quiz_prompt(CONCEPT, EXCERPTS, 3, "DL", ["Old question?"])
    assert "Write 3 multiple-choice questions" in prompt
    assert "- chain_rule.M1: Adds derivatives" in prompt
    assert "[2] Lecture 2, p. 4" in prompt
    assert "- Old question?" in prompt
    assert "set every misconception_id to null" in build_quiz_prompt({**CONCEPT, "misconceptions": []}, EXCERPTS, 3, "DL")


# --- Job ------------------------------------------------------------------------------------

JOB = "j1"
CLASS = "c1"
USER = "u1"
GRAPH = {
    "id": "g1",
    "spec": {
        "course": "DL",
        "concepts": [
            CONCEPT,
            {"id": "softmax", "name": "Softmax", "keywords": ["softmax"]},
            {"id": "dropout", "name": "Dropout", "keywords": ["dropout"]},
        ],
        "edges": [],
    },
}


def supabase_with(existing=(), graphs=(GRAPH,), fail_on=None):
    return FakeSupabase({"concept_graphs": list(graphs), "quiz_items": list(existing)}, fail_on=fail_on)


def questions(*stems):
    return json.dumps({"questions": [item(stem=s) for s in stems]})


def search_ok(query, class_id):
    assert class_id == CLASS
    return EXCERPTS


def run(supabase, complete, concept_ids=("chain_rule",), search=search_ok, per_concept=4):
    return run_generation(JOB, CLASS, list(concept_ids), USER, per_concept, supabase=supabase, search=search, complete=complete, now=fixed_now, max_workers=2)


def test_job_inserts_pending_ai_items_and_completes():
    supabase = supabase_with()
    result = run(supabase, ScriptedComplete([("Chain rule", questions("Q1?", "Q2?", "Q3?"))]), per_concept=2)
    assert result["success"] is True and result["inserted_count"] == 2

    [(table, rows)] = supabase.inserts
    assert table == "quiz_items" and len(rows) == 2
    assert rows[0]["class_id"] == CLASS and rows[0]["concept_id"] == "chain_rule"
    assert rows[0]["status"] == "pending" and rows[0]["generated_by"] == "ai" and rows[0]["created_by"] == USER
    assert set(rows[0]) == {"class_id", "concept_id", "stem", "options", "correct_index", "explanation", "sources", "status", "generated_by", "created_by"}

    running, completed = supabase.patches_for("quiz_generation_jobs")
    assert running == {"status": "running", "updated_at": fixed_now()}
    assert completed["status"] == "completed" and completed["inserted_count"] == 2 and completed["error_message"] is None
    assert completed["result"] == {"concepts": {"chain_rule": {"inserted": 2, "skipped": 0, "error": None}}, "ignored_concept_ids": []}
    assert all(params == {"id": f"eq.{JOB}", "class_id": f"eq.{CLASS}"} for name, params, _ in supabase.patches)


def test_existing_and_repeated_stems_are_skipped():
    supabase = supabase_with(existing=[{"concept_id": "chain_rule", "stem": "what is  q1"}])
    complete = ScriptedComplete([("Chain rule", questions("What is Q1?", "Q2?", "q2"))])
    result = run(supabase, complete)
    [(_, rows)] = supabase.inserts
    assert [r["stem"] for r in rows] == ["Q2?"]
    assert result["result"]["concepts"]["chain_rule"] == {"inserted": 1, "skipped": 2, "error": None}
    assert "- what is  q1" in complete.prompts[0]  # the model was told to avoid existing questions
    table, params = supabase.selects[-1]
    assert table == "quiz_items" and params["concept_id"] == 'in.("chain_rule")'


def test_one_concept_failing_does_not_stop_the_others():
    def search(query, class_id):
        if query.startswith("Dropout"):
            raise RuntimeError("qdrant down")
        if query.startswith("Softmax"):
            return []
        return EXCERPTS

    supabase = supabase_with()
    result = run(supabase, ScriptedComplete([("Chain rule", questions("Q1?"))]), concept_ids=["chain_rule", "softmax", "dropout", "ghost"], search=search)
    assert result["success"] is True and result["inserted_count"] == 1
    concepts = result["result"]["concepts"]
    assert list(concepts) == ["chain_rule", "softmax", "dropout"]
    assert concepts["softmax"]["error"] == "no lecture excerpts found for this concept"
    assert concepts["dropout"]["error"] == "retrieval failed: qdrant down"
    assert result["result"]["ignored_concept_ids"] == ["ghost"]


def test_model_garbage_and_insert_failure_are_per_concept_errors():
    supabase = supabase_with(fail_on={"insert:quiz_items"})
    complete = ScriptedComplete([("Chain rule", questions("Q1?")), ("Softmax", "no json here")])
    result = run(supabase, complete, concept_ids=["chain_rule", "softmax"])
    assert result["success"] is False  # nothing inserted and every concept errored
    concepts = result["result"]["concepts"]
    assert concepts["chain_rule"]["error"].startswith("saving questions failed")
    assert concepts["softmax"]["error"] == "model output was not a question list"
    failed = supabase.patches_for("quiz_generation_jobs")[-1]
    assert failed["status"] == "failed" and failed["error_message"].startswith("No questions could be generated")


def test_zero_valid_items_without_errors_still_completes():
    supabase = supabase_with()
    result = run(supabase, ScriptedComplete([("Chain rule", json.dumps({"questions": [item(stem="")]}))]))
    assert result["success"] is True and result["inserted_count"] == 0
    assert supabase.patches_for("quiz_generation_jobs")[-1]["status"] == "completed"


@pytest.mark.parametrize(
    "graphs, concept_ids, message",
    [
        ((), ["chain_rule"], "This class has no published concept graph."),
        ((GRAPH,), ["ghost"], "None of the requested concepts are in the published graph."),
    ],
)
def test_job_fails_without_a_graph_or_known_concepts(graphs, concept_ids, message):
    supabase = supabase_with(graphs=graphs)
    result = run(supabase, ScriptedComplete([]), concept_ids=concept_ids)
    assert result == {"success": False, "job_id": JOB, "error": message}
    failed = supabase.patches_for("quiz_generation_jobs")[-1]
    assert failed["status"] == "failed" and failed["error_message"] == message
    assert supabase.inserts == []


def test_failure_patch_errors_are_swallowed():
    supabase = supabase_with(fail_on={"patch:quiz_generation_jobs"})
    result = run(supabase, ScriptedComplete([]))
    assert result["success"] is False and result["error"] == "patch quiz_generation_jobs failed"


def test_option_feedback_is_clipped_and_optional():
    options = [dict(o) for o in item()["options"]]
    options[2]["feedback"] = "x" * (MAX_FEEDBACK_CHARS + 50)
    options[3]["feedback"] = "   "
    valid, reason = validate_quiz_item(item(options=options), CONCEPT, EXCERPTS)
    assert reason is None
    assert len(valid["options"][2]["feedback"]) == MAX_FEEDBACK_CHARS
    assert valid["options"][3]["feedback"] is None


def test_prompt_asks_for_feedback_on_every_option():
    prompt = build_quiz_prompt(CONCEPT, EXCERPTS, 3, "dl")
    assert "every option has feedback" in prompt
    assert '"feedback": "..."' in prompt
