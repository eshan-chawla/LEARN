# Final report (CMPE 258, Option 2)

`LEARN_final_report.pdf` is the compiled paper (IEEE conference format, 8 pages with references).

| Path | What it is |
|---|---|
| `main.tex`, `sections/*.tex` | LaTeX source, one file per section |
| `refs.bib` | 27 references, each checked against its publisher or archive record (below) |
| `figures/architecture.tex` | Fig. 1, TikZ (vector) |
| `figures/fig_*.pdf` | Figs. 2–5, matplotlib vector PDFs (TrueType fonts, no raster images) |
| `generated/` | Tables, `numbers.tex` (every number quoted in the prose) and `numbers.json`. Generated, don't edit |
| `scripts/make_report_assets.py` | Regenerates `generated/` and `figures/fig_*.pdf` from the raw result files |

## Rebuild

```bash
# from the repository root; --repo points at a checkout that has the result files
python3 docs/final_report/scripts/make_report_assets.py --repo .
cd docs/final_report && tectonic -X compile main.tex && cp main.pdf LEARN_final_report.pdf
```

The script stops with an error if a recomputed number disagrees with the runner's own `summary.json` (latency percentiles, correctness, per-persona next-action accuracy).

## Where the numbers come from

Pinned runs, all with tutor `gemini-2.5-flash-lite` and judge `gemini-2.5-flash`:

| Paper | Result files |
|---|---|
| Table I, Fig. 2–3 (A0–A2) | `results/single_turn/A0-single_turn_synth-2026-12-03T00-03-53-baee66`, `A1-…T02-00-40-5e7ed3`, `A2-…T02-00-40-233906` |
| Table I–II, Fig. 2–3 (A3 before / after the Critic fix) | `A3-…T02-00-40-491cbe` / `A3-…T20-56-31-aeb481` |
| Table III, Fig. 4 | `results/trajectories/dec03-scripted-s1.{jsonl,summary.json}` |
| Table IV, Fig. 5 | `results/quiz_sim/quiz-sim-s1.{summary.json,curves.csv}` |
| Benchmark and graph statistics | `data/benchmark/single_turn_synth.jsonl`, `data/concept_graph/dl_course.json` |

## Before submitting

- [ ] **Commit the experiment files to `main`.** As of Dec 7 these are untracked or modified in the main working tree, so a fresh clone cannot reproduce the paper: `results/single_turn/*single_turn_synth*`, `results/trajectories/dec03-*`, `results/quiz_sim/`, `data/benchmark/single_turn_synth.jsonl`, `data/benchmark/trajectories/p03`–`p13`, `learn/eval/generate-synthetic-benchmark.ts`, `learn/eval/run-quiz-sim.ts`, and the Critic fix in `learn/lib/tutor/critic.ts` (with its test, `learn/eval/run-single-turn.ts`, `learn/eval/single-turn-metrics.ts` and `data/benchmark/README.md`).
- [ ] **Update the main `README.md`.** Its results section still shows the Dec 1 pilot (10 items). Point it at this report and the commands above.
- [x] **Video link** added in `main.tex` (`\videolink`): https://drive.google.com/file/d/1vhIZmPBYQWt_67-nuh40GxHN3uFzJZd3/view
- [ ] **Model comparison (rubric: ≥3 LLMs including an open-weight one).** Not run. Every tutor run uses Flash-Lite, and the paper says so in its Limitations. Running A2/A3 with `--model gemini-2.5-flash`, `gemini-2.5-pro` and `glm-flash` needs the GLM endpoint variables, which `learn/.env.local` doesn't set.
- [ ] Optional: re-score A1/A2 faithfulness with the fixed evaluator Critic, so the column in Table I compares across all rows.

## Reference check (Dec 7, 2026)

Verified against ACL Anthology, PMLR, arXiv, Project Euclid or the publisher: ALCE (2023.emnlp-main.398), RAGAs (2024.eacl-demo.16), MathDial (2023.findings-emnlp.372), Bridge (2024.naacl-long.120), Whisper (PMLR 202:28492–28518), Gemini 2.5 (arXiv:2507.06261), LearnLM (arXiv:2407.12687), MemGPT (arXiv:2310.08560), hallucination survey (ACM CSUR 55(12), doi:10.1145/3571730), Kasneci et al. (doi:10.1016/j.lindif.2023.102274), Lindley 1956 (doi:10.1214/aoms/1177728069), Bloom 1984 (doi:10.3102/0013189X013006004), Brier 1950 (Mon. Wea. Rev. 78). The remaining entries (RAG, DPR, BM25, RRF, Self-Refine, Reflexion, Self-RAG, generative agents, BKT, DKT, knowledge spaces, Vygotsky, MT-Bench judge, Efron & Tibshirani) are standard references carried over from `paper/refs.bib`, with venue and pages checked.
