"""Authoring webhook: one endpoint for the instructor-facing AI jobs.

    {"webhook_secret": ..., "task": "draft_graph", "draft_id": ..., "class_id": ..., "mode": "new" | "extend"}
    {"webhook_secret": ..., "task": "generate_quiz", "job_id": ..., "class_id": ..., "created_by": ...,
     "concept_ids": ["..."], "per_concept": 4}

Only validates and enqueues; the jobs report progress through their Supabase rows.
"""

from __future__ import annotations

import hmac
import os
from typing import Any, Callable, Dict, List

DRAFT_MODES = ("new", "extend")
MAX_CONCEPT_IDS = 40
DEFAULT_PER_CONCEPT = 4
MAX_PER_CONCEPT = 6


def _fail(message: str) -> Dict[str, Any]:
    return {"success": False, "error": message}


def _authorized(data: Dict[str, Any]) -> bool:
    expected = os.environ.get("MODAL_WEBHOOK_SECRET", "")
    provided = data.get("webhook_secret")
    if not expected or not isinstance(provided, str) or not provided:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


def _required_strings(data: Dict[str, Any], fields: List[str]) -> List[str]:
    return [f for f in fields if not isinstance(data.get(f), str) or not data[f].strip()]


def _concept_ids(value: Any) -> List[str]:
    if not isinstance(value, list):
        raise ValueError("concept_ids must be an array of strings")
    ids: List[str] = []
    for item in value:
        if not isinstance(item, str) or not item.strip():
            raise ValueError("concept_ids must be an array of non-empty strings")
        if item.strip() not in ids:
            ids.append(item.strip())
    if not ids:
        raise ValueError("concept_ids must list at least one concept")
    if len(ids) > MAX_CONCEPT_IDS:
        raise ValueError(f"concept_ids can list at most {MAX_CONCEPT_IDS} concepts")
    return ids


def _per_concept(value: Any) -> int:
    if value is None:
        return DEFAULT_PER_CONCEPT
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= MAX_PER_CONCEPT:
        raise ValueError(f"per_concept must be an integer from 1 to {MAX_PER_CONCEPT}")
    return value


def authoring_webhook_impl(
    data: Dict[str, Any],
    enqueue_draft_graph: Callable[[str, str, str], Any],
    enqueue_generate_quiz: Callable[[str, str, List[str], str, int], Any],
) -> Dict[str, Any]:
    if not isinstance(data, dict) or not _authorized(data):
        return _fail("Unauthorized webhook request")

    task = data.get("task")
    if task == "draft_graph":
        missing = _required_strings(data, ["draft_id", "class_id"])
        if missing:
            return _fail(f"Missing required fields: {', '.join(missing)}")
        mode = data.get("mode")
        if mode not in DRAFT_MODES:
            return _fail(f"mode must be one of: {', '.join(DRAFT_MODES)}")
        draft_id = data["draft_id"].strip()
        enqueue_draft_graph(draft_id, data["class_id"].strip(), mode)
        return {"success": True, "message": "Draft generation started", "draft_id": draft_id}

    if task == "generate_quiz":
        missing = _required_strings(data, ["job_id", "class_id", "created_by"])
        if missing:
            return _fail(f"Missing required fields: {', '.join(missing)}")
        try:
            concept_ids = _concept_ids(data.get("concept_ids"))
            per_concept = _per_concept(data.get("per_concept"))
        except ValueError as exc:
            return _fail(str(exc))
        job_id = data["job_id"].strip()
        enqueue_generate_quiz(job_id, data["class_id"].strip(), concept_ids, data["created_by"].strip(), per_concept)
        return {"success": True, "message": "Question generation started", "job_id": job_id}

    return _fail("task must be one of: draft_graph, generate_quiz")
