from __future__ import annotations

import json

import pytest

from fakes import FakeSupabase, ScriptedComplete, fixed_now
from jobs.draft_concept_graph import NO_LECTURES_ERROR, run_draft
from spec_rules import spec_errors

DRAFT = "d1"
CLASS = "c1"

BOOKS = [
    {"id": "b1", "title": "Lecture 1: Calculus", "section_id": "s1", "position": 0},
    {"id": "b2", "title": "Lecture 2: Backprop", "section_id": "s1", "position": 1},
]
SECTIONS = [{"id": "s1", "position": 0}]
CHUNKS = [
    {"source_id": "b1", "page_number": 1, "page_chunk_index": 0, "file_name": "l1.pdf",
     "text": "Derivatives measure change. The chain rule composes derivatives of nested functions."},
    {"source_id": "b2", "page_number": 3, "page_chunk_index": 0, "file_name": "l2.pdf",
     "text": "Backpropagation applies the chain rule to compute gradients of the loss for every weight."},
    {"source_id": "b2", "page_number": 4, "page_chunk_index": 0, "file_name": "l2.pdf",
     "text": "Gradient descent uses gradients and a learning rate to update weights."},
]

PASS1 = {
    "Lecture 1: Calculus": {
        "concepts": [
            {"name": "Derivatives", "description": "Rate of change.", "keywords": ["derivatives", "change", "slope"], "pages": [1]},
            {"name": "Chain rule", "description": "Derivative of a composition.", "keywords": ["chain rule", "nested functions"],
             "misconceptions": [{"description": "Multiplies outputs instead of derivatives", "probe": "What is d/dx sin(x^2)?"}], "pages": [1]},
        ]
    },
    "Lecture 2: Backprop": {
        "concepts": [
            {"name": "The chain rule", "keywords": ["chain rule"], "pages": [3]},
            {"name": "Backpropagation", "description": "Gradients for every weight.", "keywords": ["backpropagation", "gradients", "weight"], "pages": [3]},
            {"name": "Gradient descent", "description": "Step against the gradient.", "keywords": ["gradient descent", "learning rate"], "pages": [4]},
        ]
    },
}


def pass1_reply(prompt: str) -> str:
    for title, reply in PASS1.items():
        if f'"{title}"' in prompt:
            return json.dumps(reply)
    raise AssertionError("unknown lecture")


MERGE_NEW = json.dumps(
    {
        "concepts": [
            {"existing_id": None, "name": "Derivatives", "description": "Rate of change.", "members": ["L1.C1"]},
            {"existing_id": None, "name": "Chain rule", "description": "Derivative of a composition.", "members": ["L1.C2", "L2.C1"]},
            {"existing_id": None, "name": "Backpropagation", "description": "", "members": ["L2.C2"]},
            {"existing_id": None, "name": "Gradient descent", "description": "", "members": ["L2.C3"]},
        ]
    }
)
EDGES_NEW = json.dumps(
    {
        "edges": [
            {"from": "derivatives", "to": "chain_rule", "confidence": 0.95, "reason": "chain rule composes derivatives"},
            {"from": "chain_rule", "to": "backpropagation", "confidence": 0.9, "reason": "backprop is the chain rule"},
            {"from": "backpropagation", "to": "derivatives", "confidence": 0.2, "reason": "bogus loop"},
            {"from": "backpropagation", "to": "gradient_descent", "confidence": 0.6, "reason": "gradients feed GD"},
            {"from": "ghost", "to": "chain_rule", "confidence": 0.9, "reason": ""},
        ]
    }
)


def make_supabase(spec, status="generating", books=BOOKS):
    return FakeSupabase(
        {
            "concept_graph_drafts": [{"id": DRAFT, "status": status, "spec": spec}],
            "books": books,
            "book_sections": SECTIONS,
            "classes": [{"name": "Deep Learning 101"}],
        }
    )


def complete_for(merge=MERGE_NEW, edges=EDGES_NEW, pass1=pass1_reply):
    return ScriptedComplete(
        [
            ("Below is lecture", pass1),
            ("Merge duplicates", merge),
            ("Propose the prerequisite edges", edges),
        ]
    )


EMPTY_SPEC = {"version": 1, "course": "", "defaults": {"bkt": {"pInit": 0.3, "pTransit": 0.1, "pSlip": 0.1, "pGuess": 0.2}}, "concepts": [], "edges": []}


def run(supabase, complete, mode="new"):
    return run_draft(DRAFT, CLASS, mode, supabase=supabase, scroll_chunks=lambda class_id: iter(CHUNKS), complete=complete, now=fixed_now, max_workers=2)


def saved_body(supabase):
    [(table, params, body)] = supabase.patches
    assert table == "concept_graph_drafts"
    assert params == {"id": f"eq.{DRAFT}", "class_id": f"eq.{CLASS}", "status": "eq.generating"}
    return body


def test_new_mode_builds_a_publishable_graph_with_provenance():
    supabase = make_supabase(EMPTY_SPEC)
    result = run(supabase, complete_for())
    assert result["success"] is True and result["concepts"] == 4

    body = saved_body(supabase)
    assert body["status"] == "ready" and body["error_message"] is None and body["updated_at"] == fixed_now()
    spec = body["spec"]
    assert spec_errors(spec) == []
    assert spec["course"] == "Deep Learning 101"  # empty course falls back to the class name
    assert [c["id"] for c in spec["concepts"]] == ["derivatives", "chain_rule", "backpropagation", "gradient_descent"]
    assert {(e["from"], e["to"]) for e in spec["edges"]} == {
        ("derivatives", "chain_rule"),
        ("chain_rule", "backpropagation"),
        ("backpropagation", "gradient_descent"),
    }
    chain = spec["concepts"][1]
    assert chain["misconceptions"][0]["id"] == "chain_rule.M1"
    # "nested functions" occurs in lecture 1, so it is kept.
    assert chain["keywords"] == ["chain rule", "nested functions"]

    provenance = body["provenance"]
    assert provenance["mode"] == "new" and provenance["model"] == "gemini-2.5-flash"
    assert provenance["generated_at"] == fixed_now()
    assert provenance["lectures"] == [
        {"book_id": "b1", "title": "Lecture 1: Calculus", "file_name": "l1.pdf"},
        {"book_id": "b2", "title": "Lecture 2: Backprop", "file_name": "l2.pdf"},
    ]
    assert provenance["concepts"]["chain_rule"] == {
        "sources": [{"file_name": "l1.pdf", "title": "Lecture 1: Calculus", "page": 1}, {"file_name": "l2.pdf", "title": "Lecture 2: Backprop", "page": 3}],
        "is_new": True,
    }
    assert provenance["edges"]["derivatives->chain_rule"] == {"confidence": 0.95, "reason": "chain rule composes derivatives", "is_new": True}
    dropped = {(d["kind"], d["detail"]) for d in provenance["dropped"]}
    assert ("edge", "backpropagation -> derivatives") in dropped  # lowest-confidence edge in the loop
    assert ("edge", "ghost -> chain_rule") in dropped
    assert ("keyword", 'Derivatives: "slope"') in dropped
    assert ("keyword", 'Backpropagation: "weight"') not in dropped  # plural match: "weights"/"weight"


DL_SPEC = {
    "version": 4,
    "course": "sjsu-deep-learning",
    "defaults": {"bkt": {"pInit": 0.25, "pTransit": 0.1, "pSlip": 0.1, "pGuess": 0.2}},
    "concepts": [
        {"id": "derivatives", "name": "Derivatives", "keywords": ["derivative"]},
        {"id": "chain_rule", "name": "Chain rule", "description": "Frozen.", "keywords": ["chain rule", "composite"],
         "misconceptions": [{"id": "chain_rule.M1", "description": "Old", "probe": "Old?"}], "bkt": {"pInit": 0.4}},
        {"id": "softmax_cross_entropy", "name": "Softmax and cross-entropy"},
    ],
    "edges": [{"from": "derivatives", "to": "chain_rule"}],
}


def test_extend_mode_keeps_every_existing_id_field_and_edge():
    merge = json.dumps(
        {
            "concepts": [
                {"existing_id": "derivatives", "name": "Derivatives", "members": ["L1.C1"]},
                {"existing_id": "chain_rule", "name": "Chain rule", "members": ["L1.C2", "L2.C1"]},
                {"existing_id": None, "name": "Backpropagation", "members": ["L2.C2"]},
                {"existing_id": None, "name": "Gradient descent", "members": ["L2.C3"]},
            ]
        }
    )
    edges = json.dumps(
        {
            "edges": [
                {"from": "chain_rule", "to": "derivatives", "confidence": 0.99, "reason": "reversed existing edge"},
                {"from": "chain_rule", "to": "backpropagation", "confidence": 0.9, "reason": "r"},
                {"from": "backpropagation", "to": "gradient_descent", "confidence": 0.7, "reason": "r"},
            ]
        }
    )
    supabase = make_supabase(DL_SPEC)
    complete = complete_for(merge=merge, edges=edges)
    result = run(supabase, complete, mode="extend")
    assert result["success"] is True

    spec = saved_body(supabase)["spec"]
    assert spec_errors(spec) == []
    ids = [c["id"] for c in spec["concepts"]]
    assert ids[:3] == ["derivatives", "chain_rule", "softmax_cross_entropy"]
    assert set(ids[3:]) == {"backpropagation", "gradient_descent"}
    assert spec["version"] == 4 and spec["course"] == "sjsu-deep-learning" and spec["defaults"] == DL_SPEC["defaults"]

    chain = spec["concepts"][1]
    assert chain["description"] == "Frozen." and chain["bkt"] == {"pInit": 0.4}
    assert chain["misconceptions"] == DL_SPEC["concepts"][1]["misconceptions"]  # had some: untouched
    assert chain["keywords"][:2] == ["chain rule", "composite"] and "nested functions" in chain["keywords"]
    assert spec["concepts"][2] == DL_SPEC["concepts"][2]  # not in any lecture: byte-identical

    edge_set = [(e["from"], e["to"]) for e in spec["edges"]]
    assert edge_set[0] == ("derivatives", "chain_rule")  # existing edge first and kept
    assert ("chain_rule", "derivatives") not in edge_set  # the reversal lost, even at 0.99

    provenance = saved_body(supabase)["provenance"]
    assert provenance["mode"] == "extend"
    assert provenance["edges"]["derivatives->chain_rule"]["is_new"] is False
    assert provenance["concepts"]["chain_rule"]["is_new"] is False
    assert provenance["concepts"]["backpropagation"]["is_new"] is True
    # The merge prompt listed the existing concepts so the model could reuse their ids.
    merge_prompt = next(p for p in complete.prompts if "Merge duplicates" in p)
    assert "- chain_rule | Chain rule | Frozen." in merge_prompt


def test_merge_failure_falls_back_to_name_merge():
    supabase = make_supabase(EMPTY_SPEC)
    result = run(supabase, complete_for(merge="not json"))
    assert result["success"] is True
    body = saved_body(supabase)
    ids = [c["id"] for c in body["spec"]["concepts"]]
    # "Chain rule" and "The chain rule" are different names, so both survive; nothing is lost.
    assert "chain_rule" in ids and "the_chain_rule" in ids and len(ids) == 5
    assert any(d["detail"] == "merge step" for d in body["provenance"]["dropped"])
    assert spec_errors(body["spec"]) == []


def test_edge_failure_still_saves_a_graph_without_edges():
    supabase = make_supabase(EMPTY_SPEC)
    result = run(supabase, complete_for(edges=RuntimeError("quota")))
    assert result["success"] is True
    body = saved_body(supabase)
    assert body["spec"]["edges"] == [] and spec_errors(body["spec"]) == []


def test_one_failed_lecture_is_recorded_not_fatal():
    def flaky(prompt):
        if '"Lecture 1: Calculus"' in prompt:
            raise RuntimeError("timeout")
        return pass1_reply(prompt)

    merge = json.dumps({"concepts": [{"existing_id": None, "name": n, "members": [r]} for n, r in
                                     [("Chain rule", "L2.C1"), ("Backpropagation", "L2.C2"), ("Gradient descent", "L2.C3")]]})
    edges = json.dumps({"edges": []})
    supabase = make_supabase(EMPTY_SPEC)
    result = run(supabase, complete_for(merge=merge, edges=edges, pass1=flaky))
    assert result["success"] is True
    dropped = saved_body(supabase)["provenance"]["dropped"]
    assert {"kind": "lecture", "detail": "Lecture 1: Calculus", "reason": "model call failed: timeout"} in dropped


def test_every_lecture_failing_marks_the_draft_failed():
    supabase = make_supabase(EMPTY_SPEC)
    result = run(supabase, complete_for(pass1=lambda prompt: "garbage"))
    assert result["success"] is False
    body = saved_body(supabase)
    assert body["status"] == "failed" and "could not extract concepts" in body["error_message"]
    assert "spec" not in body


def test_no_processed_lectures_fails_with_a_clear_message():
    supabase = make_supabase(EMPTY_SPEC, books=[])
    result = run(supabase, complete_for())
    assert result == {"success": False, "draft_id": DRAFT, "error": NO_LECTURES_ERROR}
    assert saved_body(supabase)["error_message"] == NO_LECTURES_ERROR


@pytest.mark.parametrize("rows", [[], [{"id": DRAFT, "status": "ready", "spec": EMPTY_SPEC}]])
def test_missing_or_finished_draft_is_left_alone(rows):
    supabase = FakeSupabase({"concept_graph_drafts": rows})
    result = run(supabase, complete_for())
    assert result["skipped"] is True
    assert supabase.patches == [] and supabase.inserts == []


def test_unknown_mode_fails_the_draft():
    supabase = make_supabase(EMPTY_SPEC)
    result = run(supabase, complete_for(), mode="rewrite")
    assert result["success"] is False and "Unknown draft mode" in saved_body(supabase)["error_message"]


def test_error_patch_failure_is_swallowed_and_messages_are_capped():
    supabase = make_supabase(EMPTY_SPEC)
    supabase.fail_on = {"select:books", "patch:concept_graph_drafts"}
    result = run(supabase, complete_for())
    assert result["success"] is False and result["error"] == "select books failed"

    long = make_supabase(EMPTY_SPEC)
    result = run(long, complete_for(pass1=lambda p: (_ for _ in ()).throw(RuntimeError("x" * 2000))))
    assert len(saved_body(long)["error_message"]) <= 500
