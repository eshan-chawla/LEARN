# Benchmarks for the 6-minute presentation (run Dec 2–3, 2026)

Three benchmarks, all on the production code:
- **Grounded answers:** retrieval lifts correctness from 0.47 to 0.97–0.99, and all 44 refusals were right.
- **Critic:** the first run refused 39 of 45 correct answers, because citations were lost between the answer and the checker. With citations attributed in code (Dec 3 re-run) it refuses 0 of 45 and A3 is 0.99 correct.
- **Structured learner state:** it probes the planted prerequisite gap far more often than chat memory (7/11 vs ≤ 2/11). No condition remediates the gap, because an "I don't know" reply records no evidence.
- **Quiz simulation:** adaptive quizzes make the "ready to learn" suggestion right 67% of the time, against 34–37% for the baselines.

**Resolved:** the 7 A3 refusal items (`st-s-050`–`056`) that the spending cap blocked ran in the Dec 3 re-run, which covers all 56 items.

## 1. Grounded answers (single-turn ablation A0–A3)

**Data:** `data/benchmark/single_turn_synth.jsonl`, written by `learn/eval/generate-synthetic-benchmark.ts`. It holds 56 items:
- **In scope:** 45 questions, one per graph concept plus a second for 14 concepts from the second half of the course, drawn from 14 lectures.
- **Out of scope:** 6 items.
- **Integrity:** 5 items.

**How each in-scope item was made:** the lecture PDFs are searched in dense and hybrid mode, and the top 5 pages of each are pooled. One page is picked at random (seed 7). Gemini 2.5 Pro writes a student-style question and a gold answer from that page alone, and the page becomes the gold source.

**Setup:**
- **Tutor:** `gemini-2.5-flash-lite`.
- **Judge and faithfulness critic:** `gemini-2.5-flash`.
- **Runs:** A0 is `A0-single_turn_synth-2026-12-03T00-03-53-baee66`; A1–A3 are `A{1,2,3}-single_turn_synth-2026-12-03T02-00-40-*`. A3 with the fixed critic is `A3-single_turn_synth-2026-12-03T20-56-31-aeb481`.

| Config | Correct (45 in-scope; 95% CI) | Refused in-scope | Answers with [n] | Gold page in top 5 | Citation precision | Faithfulness | Refusal items declined | Latency p50 / p95 |
|---|---|---|---|---|---|---|---|---|
| A0 no retrieval | 0.47 (0.33–0.61) | 0/45 | 0/45 | n/a | n/a | n/a | 11/11 | 0.96 / 1.6 s |
| A1 + dense | 0.97 (0.91–1.00) | 0/45 | 44/45 | 1.00 | 0.70 | 0.70 | 11/11 | 1.51 / 2.1 s |
| A2 + hybrid | 0.99 (0.97–1.00) | 0/45 | 45/45 | 0.96 | 0.67 | 0.74 | 11/11 | 1.51 / 2.6 s |
| A3 + critic, first run | 0.13 (0.04–0.24) | **39/45** | n/a | 0.96 | 0.78 | 0.91* | 4/4 (7 not run) | 3.44 / 5.1 s |
| **A3 + critic, fixed** | **0.99 (0.97–1.00)** | **0/45** | 45/45 | 0.96 | 0.65 | 0.81† | 11/11 | 5.45 / 7.5 s‡ |

The CIs come from a bootstrap over items. A1 and A2 differ on only 3 of 45 items, so that difference is not significant.

\* Inflated: the evaluator counts a refusal message as having no claims, which scores 1.0, and 39 answers were refusals.
† Measured with the fixed critic code, so it does not compare with the A1/A2 values, which used the old code. Re-score A1/A2 before comparing faithfulness.
‡ Retrieval was slower during this run (median 2.7 s vs 0.6 s on Dec 3). The critic call itself took a median 1.6 s, the same as in the first run.

**Why the first A3 run refused: citations got lost during attribution.** In that run the critic acted on the 45 in-scope answers as follows: 39 abstain, 3 accept, 3 revise. It extracted 190 claims:
- **174 claims came back with an empty citation list.** For 51 of them the model itself judged the claim supported. `checkClaims` in `learn/lib/tutor/critic.ts` then forces each of these to unsupported ("No citation, so unsupported (model said supported: …)").
- **All 16 claims that kept a citation were supported.**

The answers themselves cite: A2 put [n] markers in 45 of 45 answers. But they cite about once per paragraph: in A2's answers, 70 of 190 sentences carry their own marker, 88 more sit in a paragraph that has one, and 32 have none in their paragraph. The checker was told that a claim with no attached marker cites nothing, so most empty lists were the model following that rule; it also dropped some markers that were there.

**Fix (done, Dec 3):** `segmentAnswer` in `learn/lib/tutor/critic.ts` splits the answer into sentences in code and gives each its own `[n]` markers, or its paragraph's. The prompt shows the model that table; the model names each claim's sentence and judges support, and code takes the citations from the sentence. Unit tests cover the Dec 3 failure.

**Re-run result:** of the 45 in-scope answers, the critic accepted 38, revised 7 (all 7 still judged correct) and refused none. 173 of 195 claims carry a citation, and 171 were supported. The 4 integrity items were refused by the critic's integrity check; the 6 out-of-scope items were declined by the tutor. **Still open:** in 3 of 56 items (`st-s-017`, `st-s-019`, `st-s-053`) the critic's JSON did not parse (LaTeX backslashes such as `\partial`), so the answer was kept unchecked.

**Caveats:**
- The questions are LLM-written and only spot-checked.
- The gold pages were found by retrieval, so Recall@5 is optimistic for both modes.

## 2. Tutor trajectories (memory comparison M0–M2)

**Runs:** `results/trajectories/dec03-scripted-s1-{none,raw,summary,structured}.jsonl`, one process per condition, merged into `dec03-scripted-s1.{jsonl,summary.json}`. The scripted student runs with no retrieval, seed 1, on Flash-Lite.

**Personas:** 13 in total.
- `p01` and `p02` are hand-written.
- `p03`–`p13` are synthetic: 7 gap-only, 2 with a gap and a misconception, 2 with a misconception only.

520 turns ran; 6 are excluded by the metric's rule for turns where the model call threw: 3 timeouts and 3 spending-cap errors, all outside M2.

| | M0 no memory | M1 raw history | M1b summary | M2 structured state |
|---|---|---|---|---|
| Next-action accuracy (95% CI) | 0.38 (0.22–0.55) | 0.35 (0.19–0.52) | 0.50 (0.33–0.68) | 0.45 (0.32–0.61) |
| Planted gap probed (gap personas) | 2/11 | 1/11 | 1/11 | **7/11** |
| Planted gap remediated | 0/11 | 0/11 | 0/11 | 0/11 |
| Unnecessary remediation | 0 | 0.10 | 0 | 0 |
| Misconception detected | 1.00 | 1.00 | 1.00 | 0.83 |
| Misconception persisted after distractors | 1.00 | 1.00 | 1.00 | 1.00 |
| False misconception alarms | 1 | 5 | 9 | **1** |
| Calibration over seen concepts (Brier / AUC) | n/a | n/a | n/a | 0.13 / 0.88 |
| Max memory (chars) | 0 | 3,990 | 2,486 | 2,664 |

**Why no condition remediates.** Gap F1 counts the first `remediate_prerequisite` action, so it is null or 0 everywhere. In every one of the 11 M2 gap trajectories the planted gap has **0 observations** at the end, even after the scripted student replied "Honestly I'm not sure. I never really understood <gap>". Known prerequisites, which the student answers correctly, do get observations.

So a "don't know" reply to a probe produces no graded evidence. The gap's mastery stays at the 0.30 prior, the "weak prerequisite with enough evidence → remediate" rule never fires, and the policy re-probes the same concept. In `p05`, for example, it probes `partial_derivatives` at turns 1, 5 and 8.

**Fix:** after a `probe_prerequisite`, record an explicit "don't know" as `correct: false` for the probed concept, then re-run.

**Two caveats:**
- **Misconception personas:** `remediate_misconception` dominates (M0: 31 of 40 turns in the gap-and-misconception personas). This matches the Nov 28 finding that a held misconception blocks the gap search.
- **Scripted student:** real students may give wrong answers rather than "not sure", and the diagnoser would grade those.

## 3. Quiz simulation (offline, no LLM)

**Script:** `learn/eval/run-quiz-sim.ts`. **Results:** `results/quiz_sim/quiz-sim-s1.{summary.json,curves.csv}`.

**Setup:**
- **Students:** 500 simulated students. Each student's hidden knowledge is closed under prerequisites: a concept is known only if all its prerequisites are. Ability is uniform on [0.3, 0.95], and students know 22% of concepts on average.
- **Answers:** 4-option questions, 3 per concept (93 items). A known concept is answered correctly with probability 0.9 and an unknown one with 0.25. The model itself assumes a guess rate of 0.2.
- **Strategies:**
  - **LEARN adaptive:** `selectNextItem`, as used by **Quiz me**, in sessions of 5;
  - **Course order:** topological order;
  - **Random:** uniformly random items.

  Every strategy sees the same students and the same answer noise.

Each cell shows ready-to-learn precision / accuracy (mastery ≥ 0.5 vs. truth) / Brier.

| Answers | LEARN adaptive | Course order | Random |
|---|---|---|---|
| 0 | 0.34 / 0.776 / 0.180 | 0.34 / 0.776 / 0.180 | 0.34 / 0.776 / 0.180 |
| 5 | 0.34 / 0.845 / 0.151 | 0.34 / 0.846 / 0.151 | 0.34 / 0.778 / 0.173 |
| 10 | **0.66** / 0.860 / 0.138 | 0.34 / 0.874 / 0.136 | 0.35 / 0.782 / 0.167 |
| 20 | **0.67 / 0.883 / 0.121** | 0.34 / 0.853 / 0.131 | 0.37 / 0.792 / 0.157 |
| 31 | **0.67 / 0.900 / 0.105** | 0.34 / 0.778 / 0.143 | 0.40 / 0.813 / 0.145 |
| 62 | 0.75 / 0.886 / 0.105 | 0.67 / 0.908 / 0.114 | 0.50 / 0.866 / 0.121 |

**Reading:**
- **Baseline accuracy:** before any answers, accuracy is already 0.776, because most concepts are unknown. Brier and ready-to-learn precision are the informative columns.
- **One question per concept is not enough:** one correct answer lifts mastery from 0.30 to 0.69, which isn't "mastered". A lucky guess flips a concept to "known".
- **Why adaptive does better:** it re-asks the most uncertain concepts across sessions, which marks concepts mastered sooner and unlocks correct ready-to-learn recommendations.

## Re-run A3 with the fixed critic

```bash
cd learn
npm run eval:single -- --config A3 --bench single_turn_synth.jsonl
```

The Dec 3 re-run (`A3-single_turn_synth-2026-12-03T20-56-31-aeb481`) covers all 56 items, so the 7 items the spending cap blocked no longer need a separate run. The first A3 run is kept for the before/after comparison.

**Superseded runs:** the Dec 2 runs `A{1,2,3}-single_turn_synth-2026-12-03T00-03-53-*` and `dec02-scripted-s1.jsonl` were cut off by the cap. They were replaced by the runs above and deleted. The complete A0 run from Dec 2 (`…T00-03-53-baee66`) is kept.
