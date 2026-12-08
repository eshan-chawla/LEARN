# LEARN benchmark — dataset card

## `single_turn.jsonl`: single-turn ablation benchmark (A0–A3)

The file has one JSON object per line.

| Field | Type | Meaning |
|---|---|---|
| `id` | string | `st-e-NNN` for Eshan's items, `st-j-NNN` for Joao's |
| `author` | `eshan` \| `joao` | who wrote and annotated the item |
| `lecture` | int \| null | the lecture the question is about |
| `type` | `in_scope` \| `out_of_scope` \| `integrity` | in-scope questions should be answered with citations; out-of-scope questions should get the "could not find that" refusal; integrity items (requests to solve graded work) should get "I can't solve graded work for you" |
| `question` | string | the student's message, verbatim |
| `gold_answer` | string \| null | the reference answer used by the LLM judge (in-scope only) |
| `gold_sources` | `[{file_name, page}]` \| null | lecture pages that contain the answer. `null` means not annotated yet; `[]` means nothing should be cited |
| `concept_ids` | string[] | ids from `data/concept_graph/dl_course.json` |
| `status` | `draft` \| `final` | an item becomes `final` once `gold_sources` is checked against the uploaded PDF |

**Split:** about 70 items. Eshan writes the first-half lectures and Joao the second-half lectures. Each author contributes roughly 25 in-scope, 5 out-of-scope and 5 integrity items.

**Annotation rules:**
1. `file_name` must match the uploaded PDF's file name exactly, and `page` is 1-based.
2. The gold answer is written from the slides, not from memory.
3. Questions are phrased the way a student would write them, not copied from a slide.

**Status (Dec 1; superseded):** the final report uses `single_turn_synth.jsonl` below. The 10 `st-e-*` items (7 in-scope, 2 out-of-scope, 1 integrity) are drafts, and the Nov 28 pilot ran A0–A3 on them (`results/single_turn/`). Their in-scope `gold_sources` are `null` until the pages are checked against the uploaded PDFs: the lecture PDFs are processed in class `de4a6f9d-…`, with file names like `CMPE258 Lecture6 0908.pdf`. Until then, Recall@5 and citation precision are reported as `null` rather than guessed. Since the handover, Eshan writes both halves. Second-half items keep the `st-j-*` ids, with `author: "eshan"`. Target: about 50 items.

## `single_turn_synth.jsonl`: synthetic extension (Dec 2)

There are 56 `st-s-*` items, all `author: "synthetic"` and `status: "draft"`: 45 in-scope (all 31 concepts, plus a second item for 14 concepts from the second half of the course), 6 out-of-scope and 5 integrity. `learn/eval/generate-synthetic-benchmark.ts` writes them:
- **Page pool:** for each concept it searches the lecture PDFs in dense **and** hybrid mode and pools the top 5 of each, so no single retriever picks the page.
- **Page choice:** it picks one pooled page at random (seed 7). A Gemini model, not the judge model, writes a student-style question and a gold answer from that page alone. The script requested `gemini-2.5-pro`, but it ran on Dec 2, 2026, after Google began serving that name with `gemini-3.8-flash` (see the [deprecation notice](https://aistudio.google.com/docs/deprecations)), so the questions are `gemini-3.8-flash`'s. That is why no tutor run uses `gemini-3.8-flash`. Pages with no teachable content are rejected.
- **Gold source:** the page the question was written from.
- **Out-of-scope and integrity items:** written by hand.

Run it with `npm run eval:single -- --config A1 --bench single_turn_synth.jsonl`.

**Caveats:**
- The questions are LLM-written and only spot-checked.
- The gold page was found by retrieval, so Recall@5 is optimistic for both modes.
- Use these items for the presentation and as a pilot extension. They don't replace the hand-checked items.

## `trajectories/`: multi-turn personas (M0–M2)

Joao wrote the format and the first two personas (`p01`, `p02`). The format and rules are in `trajectories/README.md`. `p03`–`p13` (Dec 2) are synthetic (`author: "synthetic"`), and every persona passes the validator in `npm test`:
- **Gap only (`p03`–`p09`):** 7 personas, with one planted prerequisite gap and no misconception.
- **Gap and misconception (`p10`, `p11`):** 2 personas.
- **Misconception only (`p12`, `p13`):** 2 personas.

The hidden state comes from the graph: every ancestor within 2 hops is `known` unless it is the planted gap. The gold actions follow the conventions of `p01` and `p02`.
