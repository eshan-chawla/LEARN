"""Pure pieces of the AI concept-graph draft (modal/jobs/draft_concept_graph.py).

Nothing here does I/O: lecture text comes in as Qdrant payload dicts, model output comes in as
raw strings, and the result is a ConceptGraphSpec dict (learn/lib/tutor/types.ts) plus the
provenance the instructor reviews. Tests cover every function without a model.

Pipeline:
  rebuild pages from chunks -> pass 1 (concepts per lecture, keywords grounded in the text)
  -> pass 2 (merge into canonical concepts; extend mode reuses existing ids)
  -> pass 3 (prerequisite edges with confidence) -> repair (unknown ids, duplicates, cycles).
"""

from __future__ import annotations

import json
import math
import re
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Mapping, Sequence, Tuple

from lib.concept_tagging import normalize_text, strip_json_fences, term_pattern

DRAFT_MODEL = "gemini-2.5-flash"
CHUNK_OVERLAP_WORDS = 50  # lib/chunking.split_into_chunks(chunk_size=500, overlap=50)
MAX_LECTURE_CHARS = 60_000
MIN_CONCEPTS_PER_LECTURE = 3
MAX_CONCEPTS_PER_LECTURE = 10
MAX_KEYWORDS_PER_CANDIDATE = 8
MAX_KEYWORDS_PER_CONCEPT = 12
MAX_MISCONCEPTIONS = 2
DEFAULT_EDGE_CONFIDENCE = 0.5
DEFAULT_BKT = {"pInit": 0.3, "pTransit": 0.1, "pSlip": 0.1, "pGuess": 0.2}
CONCEPT_ID_PATTERN = re.compile(r"^[a-z][a-z0-9_]*$")
MAX_ID_LENGTH = 48


# --- Lecture text -------------------------------------------------------------------------


@dataclass
class Lecture:
    book_id: str
    title: str
    file_name: str
    pages: List[Tuple[int, str]]  # (page_number, text), ascending

    @property
    def full_text(self) -> str:
        return "\n".join(text for _, text in self.pages)

    @property
    def page_numbers(self) -> set:
        return {page for page, _ in self.pages}


def rebuild_page_text(chunks: Sequence[Tuple[int, str]], overlap: int = CHUNK_OVERLAP_WORDS) -> str:
    """Join one page's chunks in page_chunk_index order, dropping the words each chunk repeats
    from the previous one. (A 510-word page is chunked as words 0-500 and 450-510.)"""
    seen: set = set()
    words: List[str] = []
    for index, text in sorted(chunks, key=lambda item: item[0]):
        if index in seen:
            continue
        chunk_words = str(text or "").split()
        words.extend(chunk_words if not seen else chunk_words[overlap:])
        seen.add(index)
    return " ".join(words)


def group_pages(records: Iterable[Mapping[str, Any]]) -> Dict[str, Dict[str, Any]]:
    """Qdrant payloads -> {source_id: {file_name, title, pages: [(page, text)]}}."""
    by_page: Dict[str, Dict[int, List[Tuple[int, str]]]] = defaultdict(lambda: defaultdict(list))
    meta: Dict[str, Dict[str, str]] = {}
    for record in records:
        source_id = str(record.get("source_id") or "")
        if not source_id:
            continue
        try:
            page = int(record.get("page_number"))
            index = int(record.get("page_chunk_index") or 0)
        except (TypeError, ValueError):
            continue
        by_page[source_id][page].append((index, str(record.get("text") or "")))
        meta.setdefault(
            source_id,
            {"file_name": str(record.get("file_name") or ""), "title": str(record.get("title") or "")},
        )

    grouped: Dict[str, Dict[str, Any]] = {}
    for source_id, pages in by_page.items():
        rebuilt = [(page, rebuild_page_text(chunks)) for page, chunks in sorted(pages.items())]
        grouped[source_id] = {**meta[source_id], "pages": [(page, text) for page, text in rebuilt if text.strip()]}
    return grouped


def order_books(books: Sequence[Mapping[str, Any]], sections: Sequence[Mapping[str, Any]]) -> List[Mapping[str, Any]]:
    """Course order: section position (books outside a section last), then book position, title."""
    section_position = {str(section.get("id")): _as_int(section.get("position"), 0) for section in sections}

    def key(book: Mapping[str, Any]):
        section_id = str(book.get("section_id") or "")
        has_section = section_id in section_position
        return (
            0 if has_section else 1,
            section_position.get(section_id, 0),
            _as_int(book.get("position"), 0),
            str(book.get("title") or "").lower(),
        )

    return sorted(books, key=key)


def build_lectures(
    books: Sequence[Mapping[str, Any]],
    sections: Sequence[Mapping[str, Any]],
    records: Iterable[Mapping[str, Any]],
) -> List[Lecture]:
    pages_by_source = group_pages(records)
    lectures: List[Lecture] = []
    for book in order_books(books, sections):
        book_id = str(book.get("id") or "")
        source = pages_by_source.get(book_id)
        if not source or not source["pages"]:
            continue
        lectures.append(
            Lecture(
                book_id=book_id,
                title=str(book.get("title") or source["title"] or source["file_name"] or "Untitled"),
                file_name=source["file_name"],
                pages=source["pages"],
            )
        )
    return lectures


def lecture_prompt_text(lecture: Lecture, max_chars: int = MAX_LECTURE_CHARS) -> str:
    parts: List[str] = []
    used = 0
    for page, text in lecture.pages:
        block = f"[p. {page}] {text}"
        if used + len(block) > max_chars:
            remaining = max_chars - used
            if remaining > 200:
                parts.append(block[:remaining])
            parts.append("[... rest of the lecture truncated]")
            break
        parts.append(block)
        used += len(block) + 2
    return "\n\n".join(parts)


# --- Parsing helpers ----------------------------------------------------------------------


def _as_int(value: Any, default: int) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _clean(value: Any, limit: int = 600) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()[:limit] if isinstance(value, (str, int, float)) else ""


def parse_json_object(raw: Any) -> Any:
    try:
        return json.loads(strip_json_fences(raw or ""))
    except (TypeError, ValueError):
        return None


def _list_field(data: Any, key: str) -> List[Any] | None:
    if isinstance(data, dict):
        data = data.get(key)
    return data if isinstance(data, list) else None


# --- Pass 1: concepts per lecture ---------------------------------------------------------


def build_extract_prompt(lecture: Lecture, course: str, lecture_number: int) -> str:
    return (
        f"You are building a prerequisite concept map for the course \"{course or 'this course'}\".\n"
        f"Below is lecture {lecture_number}, \"{lecture.title}\", with page markers like [p. 3].\n\n"
        f"List the {MIN_CONCEPTS_PER_LECTURE} to {MAX_CONCEPTS_PER_LECTURE} most important concepts this lecture "
        "actually teaches (not ones it only mentions in passing). For each concept give:\n"
        "- name: a short noun phrase (e.g. \"Chain rule\")\n"
        "- description: 1-2 sentences a student could understand\n"
        "- keywords: 3-8 terms, each copied exactly as it appears in the lecture text\n"
        "- misconceptions: 0-2 common student misconceptions, each with a description and a probe "
        "(a short question a student holding the misconception would answer wrongly)\n"
        "- pages: the page numbers where it is taught\n\n"
        f"Lecture text:\n\"\"\"\n{lecture_prompt_text(lecture)}\n\"\"\"\n\n"
        'Answer with JSON only: {"concepts": [{"name": "...", "description": "...", "keywords": ["..."], '
        '"misconceptions": [{"description": "...", "probe": "..."}], "pages": [1]}]}'
    )


def ground_keywords(keywords: Iterable[Any], lecture_text: str) -> Tuple[List[str], List[str]]:
    """Keep keywords that literally occur in the lecture (same matcher as concept tagging, so a
    kept keyword is guaranteed to tag chunks later). Returns (kept, dropped)."""
    normalized_text = normalize_text(lecture_text)
    kept: List[str] = []
    dropped: List[str] = []
    seen: set = set()
    for raw in keywords:
        keyword = _clean(raw, 80)
        key = normalize_text(keyword)
        if not key or key in seen:
            continue
        seen.add(key)
        pattern = term_pattern(keyword)
        if pattern is not None and pattern.search(normalized_text):
            kept.append(keyword)
        else:
            dropped.append(keyword)
    return kept, dropped


def parse_misconceptions(raw: Any) -> List[Dict[str, str]]:
    result: List[Dict[str, str]] = []
    seen: set = set()
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        description = _clean(item.get("description"))
        probe = _clean(item.get("probe"))
        key = normalize_text(description)
        if description and probe and key not in seen:
            seen.add(key)
            result.append({"description": description, "probe": probe})
    return result[:MAX_MISCONCEPTIONS]


def parse_lecture_concepts(raw: Any, lecture: Lecture, lecture_index: int) -> Tuple[List[Dict[str, Any]], List[Dict[str, str]]] | None:
    """Pass-1 output -> (candidates, dropped keyword records). None when the output is unusable."""
    items = _list_field(parse_json_object(raw), "concepts")
    if items is None:
        return None

    text = lecture.full_text
    valid_pages = lecture.page_numbers
    candidates: List[Dict[str, Any]] = []
    dropped: List[Dict[str, str]] = []
    seen_names: set = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        name = _clean(item.get("name"), 120)
        key = name_key(name)
        if not name or not key or key in seen_names:
            continue
        seen_names.add(key)
        raw_keywords = item.get("keywords") if isinstance(item.get("keywords"), list) else []
        kept, missing = ground_keywords(raw_keywords[: MAX_KEYWORDS_PER_CANDIDATE * 2], text)
        for keyword in missing:
            dropped.append({"kind": "keyword", "detail": f"{name}: \"{keyword}\"", "reason": f"does not appear in {lecture.title}"})
        pages = sorted({page for page in (_as_int(p, -1) for p in (item.get("pages") or [])) if page in valid_pages})
        candidates.append(
            {
                "ref": f"L{lecture_index + 1}.C{len(candidates) + 1}",
                "lecture_index": lecture_index,
                "name": name,
                "description": _clean(item.get("description")),
                "keywords": kept[:MAX_KEYWORDS_PER_CANDIDATE],
                "misconceptions": parse_misconceptions(item.get("misconceptions")),
                "pages": pages,
                "sources": [{"file_name": lecture.file_name, "title": lecture.title, "page": page} for page in pages],
            }
        )
        if len(candidates) >= MAX_CONCEPTS_PER_LECTURE:
            break

    return (candidates, dropped) if candidates else None


# --- Ids ----------------------------------------------------------------------------------


def name_key(name: str) -> str:
    """Loose identity of a concept name: case, punctuation and a trailing plural ignored."""
    words = re.sub(r"[^a-z0-9 ]", " ", normalize_text(name)).split()
    if words and len(words[-1]) > 3 and words[-1].endswith("s") and not words[-1].endswith("ss"):
        words[-1] = words[-1][:-1]
    return " ".join(words)


def slugify_id(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", normalize_text(name)).strip("_")
    slug = re.sub(r"_+", "_", slug)[:MAX_ID_LENGTH].strip("_")
    if not slug:
        return "concept"
    if not slug[0].isalpha():
        slug = f"c_{slug}"[:MAX_ID_LENGTH].strip("_")
    return slug


def unique_id(base: str, taken: set) -> str:
    candidate = base
    suffix = 2
    while candidate in taken:
        candidate = f"{base}_{suffix}"
        suffix += 1
    taken.add(candidate)
    return candidate


# --- Pass 2: merge ------------------------------------------------------------------------


def build_merge_prompt(candidates: Sequence[Dict[str, Any]], existing: Sequence[Mapping[str, Any]], course: str) -> str:
    lines = "\n".join(f"- {c['ref']} | {c['name']} | {c['description']}" for c in candidates)
    existing_block = ""
    if existing:
        existing_lines = "\n".join(
            f"- {concept.get('id')} | {concept.get('name', '')} | {concept.get('description') or ''}" for concept in existing
        )
        existing_block = (
            "The course already has these concepts. When a candidate is the same idea, put it in a group "
            "with existing_id set to that id (never rename or drop existing concepts):\n"
            f"{existing_lines}\n\n"
        )
    return (
        f"These candidate concepts were extracted lecture by lecture from the course \"{course or 'this course'}\". "
        "Merge duplicates (the same idea taught in several lectures, or named differently) into canonical concepts. "
        "Keep genuinely different ideas separate. Every candidate ref must appear in exactly one group.\n\n"
        f"{existing_block}"
        f"Candidates (ref | name | description):\n{lines}\n\n"
        'Answer with JSON only: {"concepts": [{"existing_id": "<id or null>", "name": "...", '
        '"description": "...", "members": ["L1.C1", "L3.C2"]}]}'
    )


def parse_merge(raw: Any, candidate_refs: Sequence[str], existing_ids: Iterable[str]) -> List[Dict[str, Any]] | None:
    """Pass-2 output -> groups {existing_id, name, description, members}. Unknown refs and refs
    already claimed are ignored; candidates the model left out come back as their own groups
    via merge_leftovers. None when unusable."""
    items = _list_field(parse_json_object(raw), "concepts")
    if items is None:
        return None
    valid_refs = set(candidate_refs)
    valid_existing = set(existing_ids)
    claimed: set = set()
    groups: List[Dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        members = []
        for ref in item.get("members") or []:
            ref = str(ref).strip()
            if ref in valid_refs and ref not in claimed:
                claimed.add(ref)
                members.append(ref)
        if not members:
            continue
        existing_id = str(item.get("existing_id") or "").strip()
        groups.append(
            {
                "existing_id": existing_id if existing_id in valid_existing else None,
                "name": _clean(item.get("name"), 120),
                "description": _clean(item.get("description")),
                "members": members,
            }
        )
    return groups or None


def existing_name_index(existing: Sequence[Mapping[str, Any]]) -> Dict[str, str]:
    """name_key of each existing concept's name and id -> id."""
    index: Dict[str, str] = {}
    for concept in existing:
        concept_id = str(concept.get("id") or "")
        for key in (name_key(str(concept.get("name") or "")), name_key(concept_id.replace("_", " "))):
            if key:
                index.setdefault(key, concept_id)
    return index


def fallback_merge(candidates: Sequence[Dict[str, Any]], existing: Sequence[Mapping[str, Any]]) -> List[Dict[str, Any]]:
    """Deterministic merge by normalized name (also used for candidates pass 2 left out)."""
    existing_by_key = existing_name_index(existing)

    groups: Dict[str, Dict[str, Any]] = {}
    for candidate in candidates:
        key = name_key(candidate["name"])
        existing_id = existing_by_key.get(key)
        group_key = f"existing:{existing_id}" if existing_id else f"name:{key}"
        group = groups.setdefault(
            group_key,
            {"existing_id": existing_id, "name": candidate["name"], "description": candidate["description"], "members": []},
        )
        group["members"].append(candidate["ref"])
    return list(groups.values())


def merge_leftovers(groups: List[Dict[str, Any]], candidates: Sequence[Dict[str, Any]], existing: Sequence[Mapping[str, Any]]) -> List[Dict[str, Any]]:
    """Fold candidates the model forgot into groups with the same name (or new groups), and merge
    groups the model mapped to the same existing id."""
    claimed = {ref for group in groups for ref in group["members"]}
    leftovers = [c for c in candidates if c["ref"] not in claimed]
    existing_by_key = existing_name_index(existing)
    for group in groups:
        # A "new" concept named exactly like an existing one is that concept.
        if not group["existing_id"]:
            group["existing_id"] = existing_by_key.get(name_key(group["name"]))

    merged: List[Dict[str, Any]] = []
    by_existing: Dict[str, Dict[str, Any]] = {}
    by_name: Dict[str, Dict[str, Any]] = {}
    for group in groups:
        if group["existing_id"]:
            target = by_existing.get(group["existing_id"])
            if target is not None:
                target["members"].extend(group["members"])
                continue
            by_existing[group["existing_id"]] = group
        else:
            key = name_key(group["name"])
            if key and key in by_name:
                by_name[key]["members"].extend(group["members"])
                continue
            if key:
                by_name[key] = group
        merged.append(group)

    for group in fallback_merge(leftovers, existing):
        target = by_existing.get(group["existing_id"]) if group["existing_id"] else by_name.get(name_key(group["name"]))
        if target is not None:
            target["members"].extend(group["members"])
        else:
            merged.append(group)
            if group["existing_id"]:
                by_existing[group["existing_id"]] = group
            else:
                by_name[name_key(group["name"])] = group
    return merged


def _next_misconception_number(concept_id: str, misconceptions: Sequence[Mapping[str, Any]]) -> int:
    highest = 0
    pattern = re.compile(rf"^{re.escape(concept_id)}\.M([1-9][0-9]*)$")
    for item in misconceptions:
        match = pattern.match(str(item.get("id") or ""))
        if match:
            highest = max(highest, int(match.group(1)))
    return highest + 1


def _union_keywords(existing: Sequence[str], additions: Iterable[str], limit: int) -> List[str]:
    result = list(existing)
    seen = {normalize_text(k) for k in existing}
    for keyword in additions:
        key = normalize_text(keyword)
        if key and key not in seen and len(result) < limit:
            seen.add(key)
            result.append(keyword)
    return result


def _dedupe_sources(sources: Iterable[Mapping[str, Any]]) -> List[Dict[str, Any]]:
    seen: set = set()
    result: List[Dict[str, Any]] = []
    for source in sources:
        key = (source.get("file_name"), source.get("title"), source.get("page"))
        if key not in seen:
            seen.add(key)
            result.append(dict(source))
    return result


@dataclass
class MergedConcepts:
    concepts: List[Dict[str, Any]]
    provenance: Dict[str, Dict[str, Any]]
    first_seen: Dict[str, Tuple[int, int]]  # concept id -> (lecture index, page)
    dropped: List[Dict[str, str]] = field(default_factory=list)


def build_concepts(
    groups: Sequence[Dict[str, Any]],
    candidates: Sequence[Dict[str, Any]],
    existing: Sequence[Mapping[str, Any]],
) -> MergedConcepts:
    """Existing concepts first (unchanged except filled-in gaps), then new concepts in order of
    first appearance in the course."""
    by_ref = {c["ref"]: c for c in candidates}
    taken = {str(concept.get("id")) for concept in existing}
    dropped: List[Dict[str, str]] = []

    def first_appearance(members: Sequence[Dict[str, Any]]) -> Tuple[int, int]:
        return min((m["lecture_index"], min(m["pages"]) if m["pages"] else math.inf) for m in members)

    members_by_existing: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    new_groups: List[Tuple[Tuple[int, float], Dict[str, Any], List[Dict[str, Any]]]] = []
    for group in groups:
        members = [by_ref[ref] for ref in group["members"] if ref in by_ref]
        if not members:
            continue
        if group["existing_id"] and group["existing_id"] in taken:
            members_by_existing[group["existing_id"]].extend(members)
        else:
            new_groups.append((first_appearance(members), group, members))

    concepts: List[Dict[str, Any]] = []
    provenance: Dict[str, Dict[str, Any]] = {}
    first_seen: Dict[str, Tuple[int, int]] = {}

    for original in existing:
        concept = json.loads(json.dumps(original))  # deep copy; every existing field is kept
        concept_id = str(concept["id"])
        members = members_by_existing.get(concept_id, [])
        if members:
            keywords = concept.get("keywords") if isinstance(concept.get("keywords"), list) else []
            added = _union_keywords(keywords, (k for m in members for k in m["keywords"]), max(len(keywords), MAX_KEYWORDS_PER_CONCEPT))
            if len(added) > len(keywords):
                concept["keywords"] = added
            if not concept.get("misconceptions"):
                proposals = parse_misconceptions([mis for m in members for mis in m["misconceptions"]])
                if proposals:
                    concept["misconceptions"] = [
                        {"id": f"{concept_id}.M{n}", **mis} for n, mis in enumerate(proposals, start=1)
                    ]
            lecture_index, page = first_appearance(members)
            first_seen[concept_id] = (lecture_index, int(page) if page != math.inf else 0)
        concepts.append(concept)
        provenance[concept_id] = {
            "sources": _dedupe_sources(s for m in members for s in m["sources"]),
            "is_new": False,
        }

    for (lecture_index, page), group, members in sorted(new_groups, key=lambda item: item[0]):
        name = group["name"] or members[0]["name"]
        if not name:
            dropped.append({"kind": "concept", "detail": ", ".join(m["ref"] for m in members), "reason": "no name"})
            continue
        concept_id = unique_id(slugify_id(name), taken)
        description = group["description"] or next((m["description"] for m in members if m["description"]), "")
        keywords = _union_keywords([], (k for m in members for k in m["keywords"]), MAX_KEYWORDS_PER_CONCEPT)
        misconceptions = parse_misconceptions([mis for m in members for mis in m["misconceptions"]])
        concept: Dict[str, Any] = {"id": concept_id, "name": name}
        if description:
            concept["description"] = description
        concept["keywords"] = keywords
        if misconceptions:
            start = _next_misconception_number(concept_id, [])
            concept["misconceptions"] = [
                {"id": f"{concept_id}.M{n}", **mis} for n, mis in enumerate(misconceptions, start=start)
            ]
        concepts.append(concept)
        provenance[concept_id] = {"sources": _dedupe_sources(s for m in members for s in m["sources"]), "is_new": True}
        first_seen[concept_id] = (lecture_index, int(page) if page != math.inf else 0)

    return MergedConcepts(concepts=concepts, provenance=provenance, first_seen=first_seen, dropped=dropped)


# --- Pass 3: edges ------------------------------------------------------------------------


def build_edges_prompt(
    concepts: Sequence[Mapping[str, Any]],
    first_seen: Mapping[str, Tuple[int, int]],
    existing_edges: Sequence[Mapping[str, str]],
    course: str,
) -> str:
    def appearance(concept_id: str) -> str:
        if concept_id not in first_seen:
            return "not located in the lectures"
        lecture_index, page = first_seen[concept_id]
        return f"lecture {lecture_index + 1}, p. {page}" if page else f"lecture {lecture_index + 1}"

    lines = "\n".join(
        f"- {c['id']} | {c.get('name', '')} | first taught: {appearance(str(c['id']))} | {c.get('description') or ''}"
        for c in concepts
    )
    existing_block = ""
    if existing_edges:
        existing_lines = "\n".join(f"- {e['from']} -> {e['to']}" for e in existing_edges)
        existing_block = f"These prerequisites already exist; do not repeat them, only add missing ones:\n{existing_lines}\n\n"
    return (
        f"Propose the prerequisite edges of a concept map for the course \"{course or 'this course'}\". "
        "An edge from A to B means a student must understand A before B can be learned. "
        "Only add direct prerequisites (skip ones implied by a chain), never create loops, and use only the ids "
        "listed. Concepts taught in earlier lectures are usually prerequisites of later ones, but only when "
        "the later concept really builds on them. Give each edge a confidence between 0 and 1 and a one-line reason.\n\n"
        f"{existing_block}"
        f"Concepts (id | name | first taught | description):\n{lines}\n\n"
        'Answer with JSON only: {"edges": [{"from": "<id>", "to": "<id>", "confidence": 0.8, "reason": "..."}]}'
    )


def parse_edges(raw: Any) -> List[Dict[str, Any]] | None:
    items = _list_field(parse_json_object(raw), "edges")
    if items is None:
        return None
    edges: List[Dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        try:
            confidence = float(item.get("confidence"))
            if math.isnan(confidence):
                raise ValueError
        except (TypeError, ValueError):
            confidence = DEFAULT_EDGE_CONFIDENCE
        edges.append(
            {
                "from": str(item.get("from") or "").strip(),
                "to": str(item.get("to") or "").strip(),
                "confidence": round(min(1.0, max(0.0, confidence)), 3),
                "reason": _clean(item.get("reason"), 300),
            }
        )
    return edges


def find_cycle(nodes: Sequence[str], edges: Sequence[Tuple[str, str]]) -> List[Tuple[str, str]] | None:
    """Edges of one directed cycle, or None if the graph is acyclic."""
    adjacency: Dict[str, List[str]] = defaultdict(list)
    for source, target in edges:
        adjacency[source].append(target)
    color: Dict[str, int] = {}
    for start in nodes:
        if color.get(start):
            continue
        color[start] = 1
        stack = [(start, iter(adjacency[start]))]
        path = [start]
        while stack:
            node, successors = stack[-1]
            nxt = next(successors, None)
            if nxt is None:
                color[node] = 2
                stack.pop()
                path.pop()
                continue
            state = color.get(nxt, 0)
            if state == 1:
                cycle = path[path.index(nxt) :] + [nxt]
                return list(zip(cycle, cycle[1:]))
            if state == 0:
                color[nxt] = 1
                stack.append((nxt, iter(adjacency[nxt])))
                path.append(nxt)
    return None


def repair_edges(
    concept_ids: Sequence[str],
    existing_edges: Sequence[Mapping[str, str]],
    proposed: Sequence[Mapping[str, Any]],
) -> Tuple[List[Dict[str, str]], Dict[str, Dict[str, Any]], List[Dict[str, str]]]:
    """Existing edges are kept as-is (confidence 1). Proposed edges with unknown ids, self loops
    or duplicates are dropped, then every cycle loses its lowest-confidence new edge."""
    valid = set(concept_ids)
    order: List[Tuple[str, str]] = []
    info: Dict[Tuple[str, str], Dict[str, Any]] = {}
    dropped: List[Dict[str, str]] = []

    for edge in existing_edges:
        key = (str(edge["from"]), str(edge["to"]))
        if key not in info:
            info[key] = {"confidence": 1.0, "reason": "", "is_new": False}
            order.append(key)

    for edge in proposed:
        key = (edge["from"], edge["to"])
        label = f"{key[0]} -> {key[1]}"
        if key[0] not in valid or key[1] not in valid:
            dropped.append({"kind": "edge", "detail": label, "reason": "refers to a concept that is not in the graph"})
        elif key[0] == key[1]:
            dropped.append({"kind": "edge", "detail": label, "reason": "a concept cannot be its own prerequisite"})
        elif key in info:
            if info[key]["is_new"]:
                dropped.append({"kind": "edge", "detail": label, "reason": "duplicate"})
        else:
            info[key] = {"confidence": edge["confidence"], "reason": edge["reason"], "is_new": True}
            order.append(key)

    while True:
        cycle = find_cycle(list(concept_ids), order)
        if cycle is None:
            break
        candidates = [key for key in cycle if info[key]["is_new"]] or list(cycle)
        # Lowest confidence goes; on a tie, the most recently proposed edge goes.
        victim = min(candidates, key=lambda key: (info[key]["confidence"], -order.index(key)))
        loop = " -> ".join([cycle[0][0], *(target for _, target in cycle)])
        dropped.append(
            {
                "kind": "edge",
                "detail": f"{victim[0]} -> {victim[1]}",
                "reason": f"would create a prerequisite loop ({loop}); lowest-confidence edge in it",
            }
        )
        order.remove(victim)
        del info[victim]

    edges = [{"from": source, "to": target} for source, target in order]
    provenance = {f"{source}->{target}": info[(source, target)] for source, target in order}
    return edges, provenance, dropped


# --- Spec assembly ------------------------------------------------------------------------


def _valid_bkt(defaults: Any) -> bool:
    bkt = defaults.get("bkt") if isinstance(defaults, dict) else None
    if not isinstance(bkt, dict):
        return False
    values = [bkt.get(key) for key in ("pInit", "pTransit", "pSlip", "pGuess")]
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= 1 for v in values):
        return False
    return bkt["pSlip"] + bkt["pGuess"] < 1


def assemble_spec(base: Mapping[str, Any], course: str, concepts: List[Dict[str, Any]], edges: List[Dict[str, str]]) -> Dict[str, Any]:
    version = base.get("version")
    defaults = base.get("defaults")
    return {
        "version": version if isinstance(version, int) and not isinstance(version, bool) and version >= 1 else 1,
        "course": course,
        "defaults": json.loads(json.dumps(defaults)) if _valid_bkt(defaults) else {"bkt": dict(DEFAULT_BKT)},
        "concepts": concepts,
        "edges": edges,
    }
