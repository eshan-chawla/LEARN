"""Pure pieces of AI question-bank generation (modal/jobs/generate_quiz_items.py).

A concept + its retrieved lecture excerpts -> prompt -> model JSON -> validated multiple-choice
items ready to insert into quiz_items as "pending" (the instructor approves them).
"""

from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Mapping, Sequence, Tuple

from lib.concept_tagging import normalize_text
from lib.graph_drafting import parse_json_object

QUIZ_MODEL = "gemini-2.5-flash"
OPTION_COUNT = 4
DEFAULT_PER_CONCEPT = 4
MAX_PER_CONCEPT = 6
SEARCH_LIMIT = 6
MAX_EXCERPT_CHARS = 1800
MAX_STEM_CHARS = 1000
MAX_OPTION_CHARS = 400
MAX_EXPLANATION_CHARS = 1500
MAX_FEEDBACK_CHARS = 600
MAX_EXISTING_STEMS_IN_PROMPT = 20


def normalize_stem(stem: str) -> str:
    """Identity of a question for de-duplication: case, spacing and punctuation ignored."""
    return re.sub(r"[^a-z0-9 ]", "", normalize_text(str(stem or ""))).strip()


def _normalize_option(text: str) -> str:
    return re.sub(r"[\s.;,:!?]+$", "", normalize_text(text))


def search_query(concept: Mapping[str, Any]) -> str:
    keywords = [str(k) for k in concept.get("keywords") or [] if str(k).strip()]
    name = str(concept.get("name") or concept.get("id") or "")
    return f"{name}. {', '.join(keywords)}" if keywords else name


def build_quiz_prompt(
    concept: Mapping[str, Any],
    excerpts: Sequence[Mapping[str, Any]],
    count: int,
    course: str,
    existing_stems: Sequence[str] = (),
) -> str:
    misconceptions = [m for m in concept.get("misconceptions") or [] if isinstance(m, dict) and m.get("id")]
    misconception_block = (
        "Known misconceptions (tag a wrong option with the id of the misconception it reflects; otherwise null):\n"
        + "\n".join(f"- {m['id']}: {m.get('description', '')}" for m in misconceptions)
        + "\n\n"
        if misconceptions
        else "There are no catalogued misconceptions for this concept; set every misconception_id to null.\n\n"
    )
    excerpt_block = "\n\n".join(
        f"[{number}] {excerpt.get('title') or excerpt.get('fileName') or 'Lecture'}, p. {excerpt.get('pageNumber')}\n"
        f"{str(excerpt.get('text') or '')[:MAX_EXCERPT_CHARS]}"
        for number, excerpt in enumerate(excerpts, start=1)
    )
    avoid_block = ""
    if existing_stems:
        avoid_block = "Do not repeat these existing questions:\n" + "\n".join(
            f"- {stem}" for stem in list(existing_stems)[:MAX_EXISTING_STEMS_IN_PROMPT]
        ) + "\n\n"
    return (
        f"Write {count} multiple-choice questions for the course \"{course or 'this course'}\" that check whether a "
        f"student understands the concept \"{concept.get('name')}\""
        f"{': ' + str(concept.get('description')) if concept.get('description') else ''}.\n"
        "Rules:\n"
        f"- exactly {OPTION_COUNT} options, one correct; wrong options must be plausible to a student with a gap or "
        "misconception, not silly\n"
        "- test understanding (why, what happens if, which is true), not trivia or wording from the slides\n"
        "- base every question on the lecture excerpts below and cite the excerpt numbers you used in source_refs\n"
        "- the explanation says why the answer is right and why the tempting wrong option is wrong\n"
        "- every option has feedback for a student who picked it (1-2 sentences): for a wrong option, why it is "
        "tempting and exactly why it is wrong (name the mistaken idea if it reflects a misconception); for the "
        "correct option, why it is right. Never just say \"incorrect\" and do not refer to options by letter\n\n"
        f"{misconception_block}"
        f"{avoid_block}"
        f"Lecture excerpts:\n{excerpt_block}\n\n"
        'Answer with JSON only: {"questions": [{"stem": "...", "options": ['
        '{"text": "...", "misconception_id": null, "feedback": "..."}, '
        '{"text": "...", "misconception_id": "<id or null>", "feedback": "..."}, '
        '{"text": "...", "misconception_id": null, "feedback": "..."}, '
        '{"text": "...", "misconception_id": null, "feedback": "..."}], '
        '"correct_index": 0, "explanation": "...", "source_refs": [1]}]}'
    )


def parse_quiz_response(raw: Any) -> List[Any] | None:
    data = parse_json_object(raw)
    if isinstance(data, dict):
        data = data.get("questions")
    return data if isinstance(data, list) else None


def _strict_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().lstrip("-").isdigit():
        return int(value.strip())
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return None


def excerpt_source(excerpt: Mapping[str, Any]) -> Dict[str, Any]:
    page = _strict_int(excerpt.get("pageNumber"))
    return {"file_name": excerpt.get("fileName") or "", "title": excerpt.get("title") or "", "page": page}


def validate_quiz_item(
    raw: Any,
    concept: Mapping[str, Any],
    excerpts: Sequence[Mapping[str, Any]],
) -> Tuple[Dict[str, Any] | None, str | None]:
    """One model question -> (item, None) or (None, reason it was rejected)."""
    if not isinstance(raw, dict):
        return None, "not an object"
    stem = re.sub(r"\s+", " ", str(raw.get("stem") or "")).strip()
    if not stem:
        return None, "empty stem"
    if len(stem) > MAX_STEM_CHARS:
        return None, "stem too long"

    raw_options = raw.get("options")
    if not isinstance(raw_options, list) or len(raw_options) != OPTION_COUNT:
        return None, f"needs exactly {OPTION_COUNT} options"
    valid_misconceptions = {
        str(m.get("id")) for m in concept.get("misconceptions") or [] if isinstance(m, dict) and m.get("id")
    }
    options: List[Dict[str, Any]] = []
    seen: set = set()
    for option in raw_options:
        if isinstance(option, str):
            option = {"text": option}
        if not isinstance(option, dict):
            return None, "malformed option"
        text = re.sub(r"\s+", " ", str(option.get("text") or "")).strip()
        if not text:
            return None, "empty option"
        if len(text) > MAX_OPTION_CHARS:
            return None, "option too long"
        key = _normalize_option(text)
        if key in seen:
            return None, "duplicate options"
        seen.add(key)
        misconception_id = str(option.get("misconception_id") or "").strip()
        feedback = re.sub(r"\s+", " ", str(option.get("feedback") or "")).strip()[:MAX_FEEDBACK_CHARS] or None
        options.append(
            {
                "text": text,
                "misconception_id": misconception_id if misconception_id in valid_misconceptions else None,
                "feedback": feedback,
            }
        )

    correct_index = _strict_int(raw.get("correct_index"))
    if correct_index is None or not 0 <= correct_index < OPTION_COUNT:
        return None, "correct_index out of range"
    options[correct_index]["misconception_id"] = None  # the right answer never signals a misconception

    sources: List[Dict[str, Any]] = []
    seen_sources: set = set()
    for ref in raw.get("source_refs") or []:
        number = _strict_int(ref)
        if number is None or not 1 <= number <= len(excerpts):
            continue
        source = excerpt_source(excerpts[number - 1])
        key = (source["file_name"], source["title"], source["page"])
        if key not in seen_sources:
            seen_sources.add(key)
            sources.append(source)

    explanation = re.sub(r"\s+", " ", str(raw.get("explanation") or "")).strip()[:MAX_EXPLANATION_CHARS]
    return {
        "stem": stem,
        "options": options,
        "correct_index": correct_index,
        "explanation": explanation,
        "sources": sources,
    }, None


def validate_quiz_items(
    raw_items: Iterable[Any],
    concept: Mapping[str, Any],
    excerpts: Sequence[Mapping[str, Any]],
    limit: int,
) -> Tuple[List[Dict[str, Any]], int]:
    """Valid items (at most `limit`) and the number rejected."""
    valid: List[Dict[str, Any]] = []
    rejected = 0
    for raw in raw_items:
        item, _reason = validate_quiz_item(raw, concept, excerpts)
        if item is None:
            rejected += 1
        elif len(valid) < limit:
            valid.append(item)
    return valid, rejected
