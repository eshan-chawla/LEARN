"""AI question bank: multiple-choice items per concept, inserted as "pending" for the instructor.

Started by webhooks/authoring.py (task "generate_quiz") after the Next route inserted a
quiz_generation_jobs row. Progress goes to that row: running -> completed (inserted_count,
per-concept result) or failed (error_message). Items are inserted concept by concept as they
finish, so the instructor sees them appear while the job runs.

`run_generation` takes every dependency as an argument; `generate_quiz_items_impl` is the Modal entry.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Mapping, Sequence

from lib.quiz_generation import (
    DEFAULT_PER_CONCEPT,
    MAX_PER_CONCEPT,
    QUIZ_MODEL,
    SEARCH_LIMIT,
    build_quiz_prompt,
    normalize_stem,
    parse_quiz_response,
    search_query,
    validate_quiz_items,
)
from lib.supabase_rest import quote_in_list

MAX_ERROR_CHARS = 500
LLM_TIMEOUT_MS = 120_000

Complete = Callable[[str], str]
# (query, class_id) -> hits shaped like jobs.search_content.format_hit
Search = Callable[[str, str], List[Mapping[str, Any]]]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _generate_for_concept(
    concept: Mapping[str, Any],
    *,
    class_id: str,
    course: str,
    per_concept: int,
    existing_stems: Sequence[str],
    search: Search,
    complete: Complete,
) -> Dict[str, Any]:
    """Never raises: {"items": [...], "rejected": n, "error": str | None}."""
    try:
        excerpts = [hit for hit in search(search_query(concept), class_id) if str(hit.get("text") or "").strip()]
    except Exception as exc:
        return {"items": [], "rejected": 0, "error": f"retrieval failed: {str(exc)[:200]}"}
    if not excerpts:
        return {"items": [], "rejected": 0, "error": "no lecture excerpts found for this concept"}
    try:
        raw = complete(build_quiz_prompt(concept, excerpts, per_concept, course, existing_stems))
    except Exception as exc:
        return {"items": [], "rejected": 0, "error": f"model call failed: {str(exc)[:200]}"}
    parsed = parse_quiz_response(raw)
    if parsed is None:
        return {"items": [], "rejected": 0, "error": "model output was not a question list"}
    items, rejected = validate_quiz_items(parsed, concept, excerpts, per_concept)
    return {"items": items, "rejected": rejected, "error": None}


def run_generation(
    job_id: str,
    class_id: str,
    concept_ids: Sequence[str],
    created_by: str,
    per_concept: int = DEFAULT_PER_CONCEPT,
    *,
    supabase: Any,
    search: Search,
    complete: Complete,
    now: Callable[[], str] = _now,
    max_workers: int = 4,
) -> Dict[str, Any]:
    job_filter = {"id": f"eq.{job_id}", "class_id": f"eq.{class_id}"}
    inserted_total = 0
    results: Dict[str, Dict[str, Any]] = {}
    ignored: List[str] = []
    try:
        supabase.patch("quiz_generation_jobs", job_filter, {"status": "running", "updated_at": now()})
        per_concept = max(1, min(MAX_PER_CONCEPT, int(per_concept)))

        graphs = supabase.select("concept_graphs", {"class_id": f"eq.{class_id}", "is_active": "eq.true", "select": "id,spec"})
        if not graphs:
            raise ValueError("This class has no published concept graph.")
        spec = graphs[0].get("spec") or {}
        concepts = {str(c.get("id")): c for c in spec.get("concepts") or [] if isinstance(c, dict) and c.get("id")}
        targets = list(dict.fromkeys(cid for cid in concept_ids if cid in concepts))
        ignored = [cid for cid in dict.fromkeys(concept_ids) if cid not in concepts]
        if not targets:
            raise ValueError("None of the requested concepts are in the published graph.")
        course = str(spec.get("course") or "")

        existing_rows = supabase.select(
            "quiz_items",
            {"class_id": f"eq.{class_id}", "concept_id": quote_in_list(targets), "select": "concept_id,stem"},
        )
        stems_by_concept: Dict[str, List[str]] = {cid: [] for cid in targets}
        seen_by_concept: Dict[str, set] = {cid: set() for cid in targets}
        for row in existing_rows:
            cid = str(row.get("concept_id"))
            if cid in stems_by_concept:
                stems_by_concept[cid].append(str(row.get("stem") or ""))
                seen_by_concept[cid].add(normalize_stem(str(row.get("stem") or "")))

        with ThreadPoolExecutor(max_workers=max(1, max_workers)) as pool:
            futures = {
                pool.submit(
                    _generate_for_concept,
                    concepts[cid],
                    class_id=class_id,
                    course=course,
                    per_concept=per_concept,
                    existing_stems=stems_by_concept[cid],
                    search=search,
                    complete=complete,
                ): cid
                for cid in targets
            }
            for future in as_completed(futures):
                cid = futures[future]
                outcome = future.result()
                rows: List[Dict[str, Any]] = []
                duplicates = 0
                for item in outcome["items"]:
                    key = normalize_stem(item["stem"])
                    if not key or key in seen_by_concept[cid]:
                        duplicates += 1
                        continue
                    seen_by_concept[cid].add(key)
                    rows.append(
                        {
                            "class_id": class_id,
                            "concept_id": cid,
                            **item,
                            "status": "pending",
                            "generated_by": "ai",
                            "created_by": created_by,
                        }
                    )
                error = outcome["error"]
                inserted = 0
                if rows:
                    try:
                        returned = supabase.insert("quiz_items", rows)
                        inserted = len(returned) if returned else len(rows)
                    except Exception as exc:
                        error = f"saving questions failed: {str(exc)[:200]}"
                inserted_total += inserted
                results[cid] = {"inserted": inserted, "skipped": outcome["rejected"] + duplicates, "error": error}

        result = {"concepts": {cid: results[cid] for cid in targets}, "ignored_concept_ids": ignored}
        if inserted_total == 0 and all(results[cid]["error"] for cid in targets):
            first_error = next(results[cid]["error"] for cid in targets)
            message = f"No questions could be generated: {first_error}"[:MAX_ERROR_CHARS]
            supabase.patch(
                "quiz_generation_jobs",
                job_filter,
                {"status": "failed", "inserted_count": 0, "result": result, "error_message": message, "updated_at": now()},
            )
            return {"success": False, "job_id": job_id, "error": message, "result": result}

        supabase.patch(
            "quiz_generation_jobs",
            job_filter,
            {"status": "completed", "inserted_count": inserted_total, "result": result, "error_message": None, "updated_at": now()},
        )
        return {"success": True, "job_id": job_id, "inserted_count": inserted_total, "result": result}
    except Exception as exc:
        message = (str(exc).strip() or exc.__class__.__name__)[:MAX_ERROR_CHARS]
        try:
            supabase.patch(
                "quiz_generation_jobs",
                job_filter,
                {
                    "status": "failed",
                    "inserted_count": inserted_total,
                    "result": {"concepts": results, "ignored_concept_ids": ignored},
                    "error_message": message,
                    "updated_at": now(),
                },
            )
        except Exception:
            pass
        return {"success": False, "job_id": job_id, "error": message}


def generate_quiz_items_impl(
    job_id: str,
    class_id: str,
    concept_ids: List[str],
    created_by: str,
    per_concept: int = DEFAULT_PER_CONCEPT,
) -> Dict[str, Any]:
    """Modal entry point (secrets: gemini-api-key, supabase-credentials, qdrant-credentials)."""
    import os

    from qdrant_client import QdrantClient

    from jobs.search_content import run_search
    from lib.concept_tagging import make_gemini_complete
    from lib.supabase_rest import SupabaseRest

    supabase = SupabaseRest.from_env()
    try:
        qdrant = QdrantClient(url=os.environ["QDRANT_URL"], api_key=os.environ.get("QDRANT_API_KEY") or None, timeout=60)
        complete = make_gemini_complete(QUIZ_MODEL, timeout_ms=LLM_TIMEOUT_MS)
    except Exception as exc:
        message = f"Question job could not start: {exc}"[:MAX_ERROR_CHARS]
        try:
            supabase.patch(
                "quiz_generation_jobs",
                {"id": f"eq.{job_id}", "class_id": f"eq.{class_id}"},
                {"status": "failed", "error_message": message, "updated_at": _now()},
            )
        except Exception:
            pass
        return {"success": False, "job_id": job_id, "error": message}

    def search(query: str, search_class_id: str) -> List[Mapping[str, Any]]:
        return run_search(qdrant, query=query, class_id=search_class_id, content_types=["pdf"], limit=SEARCH_LIMIT, mode="dense")["hits"]

    return run_generation(
        job_id,
        class_id,
        concept_ids,
        created_by,
        per_concept,
        supabase=supabase,
        search=search,
        complete=complete,
    )
