"""AI-drafted concept graph from a class's processed lecture PDFs.

Started by webhooks/authoring.py (task "draft_graph") after the Next route inserted a
concept_graph_drafts row with status "generating". The job reads that row, builds the graph in
three Gemini passes (see lib/graph_drafting.py), and writes spec + provenance back with status
"ready" (or "failed" with an error message). Every write is filtered on status=generating, so a
draft the instructor deleted or that already finished is never touched.

`run_draft` takes every dependency as an argument; `draft_concept_graph_impl` is the Modal entry.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Callable, Dict, Iterable, List, Mapping

from lib.graph_drafting import (
    DRAFT_MODEL,
    Lecture,
    assemble_spec,
    build_concepts,
    build_edges_prompt,
    build_extract_prompt,
    build_lectures,
    build_merge_prompt,
    merge_leftovers,
    parse_edges,
    parse_lecture_concepts,
    parse_merge,
    repair_edges,
)

DRAFT_MODES = ("new", "extend")
NO_LECTURES_ERROR = "No processed lecture PDFs found for this class. Upload PDFs and wait for processing to finish."
MAX_ERROR_CHARS = 500
LLM_TIMEOUT_MS = 180_000
PAYLOAD_FIELDS = ["source_id", "page_number", "page_chunk_index", "text", "file_name", "title"]

Complete = Callable[[str], str]
ScrollChunks = Callable[[str], Iterable[Mapping[str, Any]]]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _extract_one(lecture: Lecture, index: int, course: str, complete: Complete):
    try:
        raw = complete(build_extract_prompt(lecture, course, index + 1))
    except Exception as exc:  # one lecture's failure is not fatal
        return None, f"model call failed: {str(exc)[:200]}"
    parsed = parse_lecture_concepts(raw, lecture, index)
    if parsed is None:
        return None, "model output had no usable concepts"
    return parsed, None


def generate_draft(
    *,
    base_spec: Mapping[str, Any],
    mode: str,
    course: str,
    lectures: List[Lecture],
    complete: Complete,
    model: str = DRAFT_MODEL,
    now: Callable[[], str] = _now,
    max_workers: int = 4,
) -> Dict[str, Any]:
    """Lectures -> {spec, provenance}. Raises when nothing usable came back from any lecture."""
    if not lectures:
        raise ValueError(NO_LECTURES_ERROR)

    existing = list(base_spec.get("concepts") or []) if mode == "extend" else []
    existing_edges = list(base_spec.get("edges") or []) if mode == "extend" else []
    dropped: List[Dict[str, str]] = []

    # Pass 1: concepts per lecture (in parallel; results stay in course order).
    with ThreadPoolExecutor(max_workers=max(1, max_workers)) as pool:
        results = list(pool.map(lambda pair: _extract_one(pair[1], pair[0], course, complete), enumerate(lectures)))
    candidates: List[Dict[str, Any]] = []
    for lecture, (parsed, error) in zip(lectures, results):
        if parsed is None:
            dropped.append({"kind": "lecture", "detail": lecture.title, "reason": error or "no concepts"})
            continue
        lecture_candidates, keyword_drops = parsed
        candidates.extend(lecture_candidates)
        dropped.extend(keyword_drops)
    if not candidates:
        raise ValueError("The AI could not extract concepts from any lecture. Try again in a few minutes.")

    # Pass 2: merge into canonical concepts (deterministic fallback on a bad answer).
    groups = None
    try:
        groups = parse_merge(
            complete(build_merge_prompt(candidates, existing, course)),
            [c["ref"] for c in candidates],
            (str(c.get("id")) for c in existing),
        )
    except Exception:
        groups = None
    if groups is None:
        dropped.append({"kind": "concept", "detail": "merge step", "reason": "AI merge failed; merged by name instead"})
    merged = build_concepts(merge_leftovers(groups or [], candidates, existing), candidates, existing)
    dropped.extend(merged.dropped)

    # Pass 3: prerequisite edges, then repair.
    proposed: List[Dict[str, Any]] = []
    try:
        parsed_edges = parse_edges(complete(build_edges_prompt(merged.concepts, merged.first_seen, existing_edges, course)))
    except Exception:
        parsed_edges = None
    if parsed_edges is None:
        dropped.append({"kind": "edge", "detail": "all proposed prerequisites", "reason": "AI edge step failed; add prerequisites by hand"})
    else:
        proposed = parsed_edges
    concept_ids = [str(c["id"]) for c in merged.concepts]
    edges, edge_provenance, edge_drops = repair_edges(concept_ids, existing_edges, proposed)
    dropped.extend(edge_drops)

    spec = assemble_spec(base_spec, course, merged.concepts, edges)
    provenance = {
        "mode": mode,
        "model": model,
        "generated_at": now(),
        "lectures": [{"book_id": l.book_id, "title": l.title, "file_name": l.file_name} for l in lectures],
        "concepts": merged.provenance,
        "edges": edge_provenance,
        "dropped": dropped,
    }
    return {"spec": spec, "provenance": provenance}


def load_lectures(supabase: Any, scroll_chunks: ScrollChunks, class_id: str) -> List[Lecture]:
    books = supabase.select(
        "books",
        {"class_id": f"eq.{class_id}", "processing_status": "eq.completed", "select": "id,title,section_id,position"},
    )
    if not books:
        return []
    sections = supabase.select("book_sections", {"class_id": f"eq.{class_id}", "select": "id,position"})
    return build_lectures(books, sections, scroll_chunks(class_id))


def _course_name(supabase: Any, base_spec: Mapping[str, Any], class_id: str) -> str:
    course = str(base_spec.get("course") or "").strip()
    if course:
        return course
    rows = supabase.select("classes", {"id": f"eq.{class_id}", "select": "name"})
    return str((rows[0] if rows else {}).get("name") or "").strip() or "Course"


def _guarded(draft_id: str, class_id: str) -> Dict[str, str]:
    return {"id": f"eq.{draft_id}", "class_id": f"eq.{class_id}", "status": "eq.generating"}


def run_draft(
    draft_id: str,
    class_id: str,
    mode: str,
    *,
    supabase: Any,
    scroll_chunks: ScrollChunks,
    complete: Complete,
    model: str = DRAFT_MODEL,
    now: Callable[[], str] = _now,
    max_workers: int = 4,
) -> Dict[str, Any]:
    try:
        rows = supabase.select(
            "concept_graph_drafts",
            {"id": f"eq.{draft_id}", "class_id": f"eq.{class_id}", "select": "id,status,spec"},
        )
        if not rows or rows[0].get("status") != "generating":
            return {"success": False, "skipped": True, "draft_id": draft_id, "reason": "draft is gone or no longer generating"}
        if mode not in DRAFT_MODES:
            raise ValueError(f"Unknown draft mode: {mode}")

        base_spec = rows[0].get("spec") or {}
        course = _course_name(supabase, base_spec, class_id)
        lectures = load_lectures(supabase, scroll_chunks, class_id)
        result = generate_draft(
            base_spec=base_spec,
            mode=mode,
            course=course,
            lectures=lectures,
            complete=complete,
            model=model,
            now=now,
            max_workers=max_workers,
        )
        updated = supabase.patch(
            "concept_graph_drafts",
            _guarded(draft_id, class_id),
            {"spec": result["spec"], "provenance": result["provenance"], "status": "ready", "error_message": None, "updated_at": now()},
        )
        spec = result["spec"]
        return {
            "success": True,
            "draft_id": draft_id,
            "saved": bool(updated),
            "concepts": len(spec["concepts"]),
            "new_concepts": sum(1 for p in result["provenance"]["concepts"].values() if p["is_new"]),
            "edges": len(spec["edges"]),
            "dropped": len(result["provenance"]["dropped"]),
        }
    except Exception as exc:
        message = str(exc).strip() or exc.__class__.__name__
        try:
            supabase.patch(
                "concept_graph_drafts",
                _guarded(draft_id, class_id),
                {"status": "failed", "error_message": message[:MAX_ERROR_CHARS], "updated_at": now()},
            )
        except Exception:
            pass
        return {"success": False, "draft_id": draft_id, "error": message[:MAX_ERROR_CHARS]}


def make_qdrant_scroll(client: Any, collection_name: str, batch_size: int = 256) -> ScrollChunks:
    def scroll(class_id: str) -> Iterable[Mapping[str, Any]]:
        from qdrant_client.models import FieldCondition, Filter, MatchValue

        scroll_filter = Filter(
            must=[
                FieldCondition(key="class_id", match=MatchValue(value=class_id)),
                FieldCondition(key="content_type", match=MatchValue(value="pdf")),
            ]
        )
        offset = None
        while True:
            records, offset = client.scroll(
                collection_name=collection_name,
                scroll_filter=scroll_filter,
                limit=batch_size,
                offset=offset,
                with_payload=PAYLOAD_FIELDS,
                with_vectors=False,
            )
            for record in records:
                yield dict(record.payload or {})
            if not records or offset is None:
                break

    return scroll


def draft_concept_graph_impl(draft_id: str, class_id: str, mode: str) -> Dict[str, Any]:
    """Modal entry point (secrets: gemini-api-key, supabase-credentials, qdrant-credentials)."""
    import os

    from qdrant_client import QdrantClient

    from lib.concept_tagging import make_gemini_complete
    from lib.constants import get_collection_name
    from lib.supabase_rest import SupabaseRest

    supabase = SupabaseRest.from_env()
    try:
        qdrant = QdrantClient(url=os.environ["QDRANT_URL"], api_key=os.environ.get("QDRANT_API_KEY") or None, timeout=60)
        complete = make_gemini_complete(DRAFT_MODEL, timeout_ms=LLM_TIMEOUT_MS)
    except Exception as exc:
        message = f"Draft job could not start: {exc}"[:MAX_ERROR_CHARS]
        try:
            supabase.patch("concept_graph_drafts", _guarded(draft_id, class_id), {"status": "failed", "error_message": message, "updated_at": _now()})
        except Exception:
            pass
        return {"success": False, "draft_id": draft_id, "error": message}

    return run_draft(
        draft_id,
        class_id,
        mode,
        supabase=supabase,
        scroll_chunks=make_qdrant_scroll(qdrant, get_collection_name()),
        complete=complete,
    )
