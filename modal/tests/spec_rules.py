"""Python mirror of the error rules in learn/lib/tutor/graph-validate.ts (warnings ignored), so
tests can assert that an AI draft is publishable without running the TypeScript."""
from __future__ import annotations

import re
from typing import Any, Dict, List

CONCEPT_ID_PATTERN = re.compile(r"^[a-z][a-z0-9_]*$")


def _probability(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value <= 1


def spec_errors(spec: Dict[str, Any]) -> List[str]:
    errors: List[str] = []
    if not isinstance(spec, dict) or not isinstance(spec.get("concepts"), list) or not isinstance(spec.get("edges"), list):
        return ["invalid_spec"]
    if not isinstance(spec.get("course"), str) or not spec["course"].strip():
        errors.append("missing_course")
    version = spec.get("version")
    if not isinstance(version, int) or isinstance(version, bool) or version < 1:
        errors.append("invalid_version")
    bkt = (spec.get("defaults") or {}).get("bkt") if isinstance(spec.get("defaults"), dict) else None
    if not isinstance(bkt, dict) or not all(_probability(bkt.get(k)) for k in ("pInit", "pTransit", "pSlip", "pGuess")):
        errors.append("invalid_bkt")
    elif bkt["pSlip"] + bkt["pGuess"] >= 1:
        errors.append("invalid_bkt")
    if not spec["concepts"]:
        errors.append("no_concepts")

    ids: List[str] = []
    misconception_ids = set()
    for concept in spec["concepts"]:
        cid = str(concept.get("id") or "").strip()
        if not cid:
            errors.append("empty_concept_id")
        elif not CONCEPT_ID_PATTERN.match(cid):
            errors.append(f"invalid_concept_id:{cid}")
        if cid in ids:
            errors.append(f"duplicate_concept_id:{cid}")
        ids.append(cid)
        if not str(concept.get("name") or "").strip():
            errors.append(f"empty_concept_name:{cid}")
        keywords = concept.get("keywords")
        if keywords is not None and (not isinstance(keywords, list) or any(not isinstance(k, str) for k in keywords)):
            errors.append(f"invalid_keywords:{cid}")
        for mis in concept.get("misconceptions") or []:
            mid = str(mis.get("id") or "")
            if not re.match(rf"^{re.escape(cid)}\.M[1-9][0-9]*$", mid):
                errors.append(f"invalid_misconception_id:{mid}")
            if mid in misconception_ids:
                errors.append(f"duplicate_misconception_id:{mid}")
            misconception_ids.add(mid)
            if not str(mis.get("description") or "").strip():
                errors.append(f"empty_misconception_description:{mid}")
            if not str(mis.get("probe") or "").strip():
                errors.append(f"empty_probe:{mid}")

    valid = set(ids)
    seen = set()
    clean_edges = []
    for edge in spec["edges"]:
        key = (edge.get("from"), edge.get("to"))
        if key[0] not in valid or key[1] not in valid:
            errors.append(f"unknown_edge_concept:{key}")
        elif key[0] == key[1]:
            errors.append(f"self_loop:{key}")
        elif key in seen:
            errors.append(f"duplicate_edge:{key}")
        else:
            seen.add(key)
            clean_edges.append(key)

    # Kahn's algorithm leftovers = concepts on a cycle.
    indegree = {cid: 0 for cid in valid}
    dependents: Dict[str, List[str]] = {cid: [] for cid in valid}
    for source, target in clean_edges:
        indegree[target] += 1
        dependents[source].append(target)
    ready = [cid for cid, degree in indegree.items() if degree == 0]
    done = set()
    while ready:
        cid = ready.pop()
        done.add(cid)
        for nxt in dependents[cid]:
            indegree[nxt] -= 1
            if indegree[nxt] == 0:
                ready.append(nxt)
    if done != valid:
        errors.append("cycle")
    return errors
