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
# from the repository root (needs numpy and matplotlib: pip install -r analysis/requirements.txt)
python3 paper/scripts/make_report_assets.py
cd paper && tectonic -X compile main.tex && cp main.pdf LEARN_final_report.pdf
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

## Reference check (Dec 7, 2026)

Verified against ACL Anthology, PMLR, arXiv, Project Euclid or the publisher: ALCE (2023.emnlp-main.398), RAGAs (2024.eacl-demo.16), MathDial (2023.findings-emnlp.372), Bridge (2024.naacl-long.120), Whisper (PMLR 202:28492–28518), Gemini 2.5 (arXiv:2507.06261), LearnLM (arXiv:2407.12687), MemGPT (arXiv:2310.08560), hallucination survey (ACM CSUR 55(12), doi:10.1145/3571730), Kasneci et al. (doi:10.1016/j.lindif.2023.102274), Lindley 1956 (doi:10.1214/aoms/1177728069), Bloom 1984 (doi:10.3102/0013189X013006004), Brier 1950 (Mon. Wea. Rev. 78). The remaining entries (RAG, DPR, BM25, RRF, Self-Refine, Reflexion, Self-RAG, generative agents, BKT, DKT, knowledge spaces, Vygotsky, MT-Bench judge, Efron & Tibshirani) are standard references carried over from the earlier draft, with venue and pages checked.
