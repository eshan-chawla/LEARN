from __future__ import annotations

import json

from lib.chunking import split_into_chunks
from lib.graph_drafting import (
    Lecture,
    assemble_spec,
    build_concepts,
    build_lectures,
    fallback_merge,
    find_cycle,
    ground_keywords,
    group_pages,
    lecture_prompt_text,
    merge_leftovers,
    name_key,
    order_books,
    parse_edges,
    parse_lecture_concepts,
    parse_merge,
    rebuild_page_text,
    repair_edges,
    slugify_id,
    unique_id,
)


# --- Page rebuild -------------------------------------------------------------------------


def _words(n, start=0):
    return " ".join(f"w{i}" for i in range(start, start + n))


def test_rebuild_inverts_split_into_chunks():
    for count in (10, 499, 500, 510, 950, 1000, 1337):
        text = _words(count)
        chunks = list(enumerate(split_into_chunks(text)))
        assert rebuild_page_text(chunks) == text, count


def test_rebuild_orders_by_page_chunk_index_and_ignores_duplicates():
    text = _words(1200)
    chunks = list(enumerate(split_into_chunks(text)))
    shuffled = [chunks[2], chunks[0], chunks[1], chunks[0]]
    assert rebuild_page_text(shuffled) == text


def test_rebuild_short_tail_chunk_inside_overlap_adds_nothing():
    # A 500-word page yields chunk 0 (0-500) and a 50-word tail (450-500) that is all overlap.
    chunks = list(enumerate(split_into_chunks(_words(500))))
    assert rebuild_page_text(chunks) == _words(500)


def test_group_pages_and_build_lectures_in_course_order():
    records = [
        {"source_id": "b2", "page_number": 2, "page_chunk_index": 0, "text": "page two of b2", "file_name": "l2.pdf"},
        {"source_id": "b2", "page_number": 1, "page_chunk_index": 0, "text": "page one of b2", "file_name": "l2.pdf"},
        {"source_id": "b1", "page_number": 1, "page_chunk_index": 0, "text": "only page", "file_name": "l1.pdf"},
        {"source_id": "b3", "page_number": 1, "page_chunk_index": 0, "text": "   ", "file_name": "l3.pdf"},
        {"source_id": "", "page_number": 1, "text": "orphan"},
    ]
    grouped = group_pages(records)
    assert grouped["b2"]["pages"] == [(1, "page one of b2"), (2, "page two of b2")]
    assert grouped["b3"]["pages"] == []

    books = [
        {"id": "b2", "title": "Lecture 2", "section_id": "s1", "position": 1},
        {"id": "b1", "title": "Lecture 1", "section_id": "s1", "position": 0},
        {"id": "b3", "title": "Empty", "section_id": "s1", "position": 2},
        {"id": "b9", "title": "Not processed into Qdrant", "section_id": None, "position": 0},
    ]
    lectures = build_lectures(books, [{"id": "s1", "position": 0}], records)
    assert [l.book_id for l in lectures] == ["b1", "b2"]
    assert lectures[0].file_name == "l1.pdf" and lectures[0].title == "Lecture 1"


def test_order_books_sections_then_position_then_title_unsectioned_last():
    books = [
        {"id": "loose", "title": "A", "section_id": None, "position": 0},
        {"id": "s2b", "title": "B", "section_id": "s2", "position": 0},
        {"id": "s1b", "title": "b", "section_id": "s1", "position": 1},
        {"id": "s1a2", "title": "Z", "section_id": "s1", "position": 0},
        {"id": "s1a1", "title": "a", "section_id": "s1", "position": 0},
    ]
    sections = [{"id": "s1", "position": 0}, {"id": "s2", "position": 1}]
    assert [b["id"] for b in order_books(books, sections)] == ["s1a1", "s1a2", "s1b", "s2b", "loose"]


def test_lecture_prompt_text_marks_pages_and_truncates():
    lecture = Lecture("b", "T", "t.pdf", [(1, "alpha " * 100), (2, "beta " * 100)])
    text = lecture_prompt_text(lecture)
    assert text.startswith("[p. 1] alpha") and "[p. 2] beta" in text
    short = lecture_prompt_text(lecture, max_chars=1000)
    assert "[p. 2]" in short and short.endswith("[... rest of the lecture truncated]") and len(short) < 1100
    assert "[p. 2]" not in lecture_prompt_text(lecture, max_chars=700)


# --- Keyword grounding and pass-1 parsing -------------------------------------------------


def test_ground_keywords_keeps_only_literal_occurrences():
    text = "Back-propagation applies the chain rule to every weight; gradients flow backwards."
    kept, dropped = ground_keywords(["chain rule", "backpropagation", "back propagation", "gradient", "Jacobian", "Chain Rule"], text)
    assert kept == ["chain rule", "back propagation", "gradient"]
    assert dropped == ["backpropagation", "Jacobian"]


LECTURE = Lecture(
    "b1",
    "Lecture 3: Backprop",
    "lec3.pdf",
    [(4, "The chain rule composes derivatives."), (5, "Backpropagation computes gradients with the chain rule.")],
)


def test_parse_lecture_concepts_grounds_keywords_filters_pages_and_records_drops():
    raw = json.dumps(
        {
            "concepts": [
                {
                    "name": "Chain rule",
                    "description": "Derivative of a composition.",
                    "keywords": ["chain rule", "derivatives", "Leibniz notation"],
                    "misconceptions": [
                        {"description": "Adds the derivatives", "probe": "d/dx sin(x^2)?"},
                        {"description": "no probe"},
                        {"description": "Adds the derivatives", "probe": "duplicate"},
                    ],
                    "pages": [4, 5, 99, "x"],
                },
                {"name": "chain rules", "keywords": []},  # same concept again: skipped
                {"name": "", "keywords": ["x"]},
                "junk",
                {"name": "Backpropagation", "keywords": ["backpropagation", "gradients"], "pages": [5]},
            ]
        }
    )
    candidates, dropped = parse_lecture_concepts(f"```json\n{raw}\n```", LECTURE, 2)
    assert [c["name"] for c in candidates] == ["Chain rule", "Backpropagation"]
    chain = candidates[0]
    assert chain["ref"] == "L3.C1" and chain["lecture_index"] == 2
    assert chain["keywords"] == ["chain rule", "derivatives"]
    assert chain["pages"] == [4, 5]
    assert chain["sources"] == [
        {"file_name": "lec3.pdf", "title": "Lecture 3: Backprop", "page": 4},
        {"file_name": "lec3.pdf", "title": "Lecture 3: Backprop", "page": 5},
    ]
    assert chain["misconceptions"] == [{"description": "Adds the derivatives", "probe": "d/dx sin(x^2)?"}]
    assert dropped == [{"kind": "keyword", "detail": 'Chain rule: "Leibniz notation"', "reason": "does not appear in Lecture 3: Backprop"}]


def test_parse_lecture_concepts_unusable_output_is_none():
    assert parse_lecture_concepts("not json", LECTURE, 0) is None
    assert parse_lecture_concepts('{"concepts": []}', LECTURE, 0) is None
    assert parse_lecture_concepts('{"items": [{"name": "x"}]}', LECTURE, 0) is None


# --- Ids ------------------------------------------------------------------------------------


def test_slugify_and_unique_ids():
    assert slugify_id("Softmax & Cross-Entropy") == "softmax_cross_entropy"
    assert slugify_id("2D convolution") == "c_2d_convolution"
    assert slugify_id("!!!") == "concept"
    assert len(slugify_id("word " * 40)) <= 48
    taken = {"chain_rule"}
    assert unique_id("chain_rule", taken) == "chain_rule_2"
    assert unique_id("chain_rule", taken) == "chain_rule_3"
    assert unique_id("softmax", taken) == "softmax"


def test_name_key_ignores_case_punctuation_and_plural():
    assert name_key("Activation Functions") == name_key("activation function")
    assert name_key("Loss") == "loss"  # not stripped to "los"


# --- Merge ----------------------------------------------------------------------------------


def _cand(ref, name, lecture_index=0, pages=(1,), keywords=(), misconceptions=(), description=""):
    return {
        "ref": ref,
        "lecture_index": lecture_index,
        "name": name,
        "description": description or f"About {name}.",
        "keywords": list(keywords),
        "misconceptions": list(misconceptions),
        "pages": list(pages),
        "sources": [{"file_name": f"l{lecture_index + 1}.pdf", "title": f"L{lecture_index + 1}", "page": p} for p in pages],
    }


def test_parse_merge_ignores_unknown_and_double_claimed_refs():
    raw = json.dumps(
        {
            "concepts": [
                {"existing_id": "chain_rule", "name": "Chain rule", "members": ["L1.C1", "L9.C9"]},
                {"existing_id": "made_up", "name": "Gradient", "members": ["L1.C2", "L1.C1"]},
                {"existing_id": None, "name": "Empty", "members": ["nope"]},
            ]
        }
    )
    groups = parse_merge(raw, ["L1.C1", "L1.C2"], ["chain_rule"])
    assert groups == [
        {"existing_id": "chain_rule", "name": "Chain rule", "description": "", "members": ["L1.C1"]},
        {"existing_id": None, "name": "Gradient", "description": "", "members": ["L1.C2"]},
    ]
    assert parse_merge("garbage", ["L1.C1"], []) is None
    assert parse_merge('{"concepts": [{"members": ["zzz"]}]}', ["L1.C1"], []) is None


def test_fallback_merge_groups_by_name_and_maps_to_existing():
    candidates = [
        _cand("L1.C1", "Chain rule"),
        _cand("L2.C1", "Activation functions", 1),
        _cand("L3.C1", "activation function", 2),
        _cand("L3.C2", "Dropout", 2),
    ]
    groups = fallback_merge(candidates, [{"id": "chain_rule", "name": "The chain rule"}, {"id": "dropout", "name": "Drop-out regularisation"}])
    by_members = {tuple(g["members"]): g["existing_id"] for g in groups}
    assert by_members == {("L1.C1",): "chain_rule", ("L2.C1", "L3.C1"): None, ("L3.C2",): "dropout"}


def test_merge_leftovers_folds_forgotten_candidates_and_duplicate_existing_groups():
    candidates = [_cand("L1.C1", "Chain rule"), _cand("L2.C1", "Chain rule", 1), _cand("L2.C2", "Momentum", 1), _cand("L3.C1", "Momentum", 2)]
    groups = [
        {"existing_id": "chain_rule", "name": "Chain rule", "description": "", "members": ["L1.C1"]},
        {"existing_id": "chain_rule", "name": "Chain rule again", "description": "", "members": ["L2.C1"]},
        {"existing_id": None, "name": "Momentum", "description": "", "members": ["L2.C2"]},
    ]
    merged = merge_leftovers(groups, candidates, [{"id": "chain_rule", "name": "Chain rule"}])
    assert [(g["existing_id"], g["members"]) for g in merged] == [
        ("chain_rule", ["L1.C1", "L2.C1"]),
        (None, ["L2.C2", "L3.C1"]),
    ]


def test_merge_leftovers_maps_a_new_group_named_like_an_existing_concept():
    candidates = [_cand("L1.C1", "Gradient descent")]
    groups = [{"existing_id": None, "name": "Gradient Descent", "description": "", "members": ["L1.C1"]}]
    merged = merge_leftovers(groups, candidates, [{"id": "gradient_descent", "name": "Gradient descent"}])
    assert merged[0]["existing_id"] == "gradient_descent"


EXISTING = [
    {
        "id": "chain_rule",
        "name": "Chain rule",
        "description": "Kept verbatim.",
        "keywords": ["chain rule"],
        "bkt": {"pInit": 0.5},
        "misconceptions": [{"id": "chain_rule.M1", "description": "Old", "probe": "Old probe?"}],
    },
    {"id": "gradient_descent", "name": "Gradient descent", "keywords": ["gradient descent", "learning rate", "step"]},
]


def test_build_concepts_extend_keeps_existing_fields_and_only_fills_gaps():
    candidates = [
        _cand("L1.C1", "Chain rule", 0, (3,), keywords=["chain rule", "composition"], misconceptions=[{"description": "New", "probe": "?"}]),
        _cand("L2.C1", "Gradient descent", 1, (2,), keywords=["descent direction"], misconceptions=[{"description": "Bigger rate is faster", "probe": "Rate 10?"}]),
        _cand("L2.C2", "Momentum", 1, (7, 5), keywords=["momentum", "velocity"], misconceptions=[{"description": "Same as Adam", "probe": "Diff?"}]),
        _cand("L1.C2", "Chain Rule", 0, (9,)),  # forgotten by the model, same name as an existing concept
    ]
    groups = [
        {"existing_id": "chain_rule", "name": "Chain rule", "description": "", "members": ["L1.C1", "L1.C2"]},
        {"existing_id": "gradient_descent", "name": "GD", "description": "", "members": ["L2.C1"]},
        {"existing_id": None, "name": "Momentum", "description": "", "members": ["L2.C2"]},
    ]
    merged = build_concepts(groups, candidates, EXISTING)
    chain, gd, momentum = merged.concepts
    # Existing concept: every original field kept; keyword added; misconceptions untouched (it had some).
    assert chain["description"] == "Kept verbatim." and chain["bkt"] == {"pInit": 0.5}
    assert chain["keywords"] == ["chain rule", "composition"]
    assert chain["misconceptions"] == EXISTING[0]["misconceptions"]
    # Existing concept without misconceptions gets the proposed ones.
    assert gd["name"] == "Gradient descent"
    assert gd["keywords"] == ["gradient descent", "learning rate", "step", "descent direction"]
    assert gd["misconceptions"] == [{"id": "gradient_descent.M1", "description": "Bigger rate is faster", "probe": "Rate 10?"}]
    # New concept.
    assert momentum == {
        "id": "momentum",
        "name": "Momentum",
        "description": "About Momentum.",
        "keywords": ["momentum", "velocity"],
        "misconceptions": [{"id": "momentum.M1", "description": "Same as Adam", "probe": "Diff?"}],
    }
    assert merged.provenance["momentum"] == {
        "sources": [{"file_name": "l2.pdf", "title": "L2", "page": 7}, {"file_name": "l2.pdf", "title": "L2", "page": 5}],
        "is_new": True,
    }
    assert merged.provenance["chain_rule"]["is_new"] is False
    assert [s["page"] for s in merged.provenance["chain_rule"]["sources"]] == [3, 9]
    assert merged.first_seen["momentum"] == (1, 5)
    assert EXISTING[0]["keywords"] == ["chain rule"]  # input not mutated


def test_build_concepts_new_concepts_follow_course_order_and_dedupe_ids():
    candidates = [_cand("L2.C1", "Attention", 1, (4,)), _cand("L1.C1", "Chain rule", 0, (2,)), _cand("L1.C2", "Chain-rule", 0, (8,))]
    groups = [
        {"existing_id": None, "name": "Attention", "description": "", "members": ["L2.C1"]},
        {"existing_id": None, "name": "Chain rule", "description": "", "members": ["L1.C1"]},
        {"existing_id": None, "name": "Chain rule (again)", "description": "", "members": ["L1.C2"]},
    ]
    merged = build_concepts(groups, candidates, [])
    assert [c["id"] for c in merged.concepts] == ["chain_rule", "chain_rule_again", "attention"]


# --- Edges ----------------------------------------------------------------------------------


def test_parse_edges_clamps_confidence_and_defaults_missing():
    edges = parse_edges('{"edges": [{"from": "a", "to": "b", "confidence": 1.7, "reason": "r"}, {"from": "b", "to": "c"}, 3]}')
    assert edges == [
        {"from": "a", "to": "b", "confidence": 1.0, "reason": "r"},
        {"from": "b", "to": "c", "confidence": 0.5, "reason": ""},
    ]
    assert parse_edges("nope") is None


def test_find_cycle():
    assert find_cycle(["a", "b", "c"], [("a", "b"), ("b", "c")]) is None
    cycle = find_cycle(["a", "b", "c"], [("a", "b"), ("b", "c"), ("c", "a")])
    assert sorted(cycle) == [("a", "b"), ("b", "c"), ("c", "a")]


def test_repair_drops_unknown_self_loop_duplicates_and_keeps_existing():
    existing = [{"from": "a", "to": "b"}]
    proposed = [
        {"from": "a", "to": "b", "confidence": 0.9, "reason": "already there"},
        {"from": "b", "to": "c", "confidence": 0.8, "reason": "builds on"},
        {"from": "b", "to": "c", "confidence": 0.7, "reason": "again"},
        {"from": "c", "to": "c", "confidence": 0.9, "reason": ""},
        {"from": "x", "to": "a", "confidence": 0.9, "reason": ""},
    ]
    edges, provenance, dropped = repair_edges(["a", "b", "c"], existing, proposed)
    assert edges == [{"from": "a", "to": "b"}, {"from": "b", "to": "c"}]
    assert provenance["a->b"] == {"confidence": 1.0, "reason": "", "is_new": False}
    assert provenance["b->c"] == {"confidence": 0.8, "reason": "builds on", "is_new": True}
    assert [d["reason"] for d in dropped] == [
        "duplicate",
        "a concept cannot be its own prerequisite",
        "refers to a concept that is not in the graph",
    ]


def test_cycle_repair_removes_lowest_confidence_new_edge_never_existing():
    existing = [{"from": "a", "to": "b"}]
    proposed = [
        {"from": "b", "to": "c", "confidence": 0.9, "reason": ""},
        {"from": "c", "to": "a", "confidence": 0.4, "reason": ""},  # closes a -> b -> c -> a
        {"from": "c", "to": "b", "confidence": 0.95, "reason": ""},  # closes b -> c -> b
        {"from": "a", "to": "c", "confidence": 0.3, "reason": ""},  # fine
    ]
    edges, provenance, dropped = repair_edges(["a", "b", "c"], existing, proposed)
    kept = {(e["from"], e["to"]) for e in edges}
    assert ("a", "b") in kept  # existing edge survives even at lower "confidence" ordering
    assert ("c", "a") not in kept
    assert ("b", "c") not in kept  # 0.9 < 0.95 in the b <-> c loop
    assert ("c", "b") in kept and ("a", "c") in kept
    assert find_cycle(["a", "b", "c"], list(kept)) is None
    assert {d["detail"] for d in dropped} == {"c -> a", "b -> c"}
    assert all("loop" in d["reason"] for d in dropped)


def test_assemble_spec_keeps_valid_base_fields_and_fills_defaults():
    spec = assemble_spec({"version": 3, "defaults": {"bkt": {"pInit": 0.2, "pTransit": 0.1, "pSlip": 0.1, "pGuess": 0.2}}}, "DL", [], [])
    assert spec["version"] == 3 and spec["defaults"]["bkt"]["pInit"] == 0.2
    bad = assemble_spec({"version": 0, "defaults": {"bkt": {"pInit": 2}}}, "DL", [], [])
    assert bad["version"] == 1 and bad["defaults"] == {"bkt": {"pInit": 0.3, "pTransit": 0.1, "pSlip": 0.1, "pGuess": 0.2}}
    assert list(spec) == ["version", "course", "defaults", "concepts", "edges"]
