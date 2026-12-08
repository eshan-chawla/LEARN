# Final report (CMPE 258, Option 2)

`LEARN_final_report.pdf` is the compiled paper (IEEE conference format, 10 pages with references).

| Path | What it is |
|---|---|
| `main.tex`, `sections/*.tex` | LaTeX source, one file per section |
| `refs.bib` | 32 references, each checked against its publisher, archive record or web page (below) |
| `figures/architecture.tex` | Fig. 1, TikZ (vector) |
| `figures/fig_*.pdf` | Figs. 2–6, matplotlib vector PDFs (TrueType fonts, no raster images) |
| `generated/` | Tables, `numbers.tex` (every number quoted in the prose) and `numbers.json`. Generated, don't edit |
| `scripts/make_report_assets.py` | Regenerates `generated/` and `figures/fig_*.pdf` from the raw result files |

## Rebuild

```bash
# from the repository root (needs numpy and matplotlib: pip install -r analysis/requirements.txt)
python3 paper/scripts/make_report_assets.py
cd paper && tectonic -X compile main.tex && cp main.pdf LEARN_final_report.pdf
```

The script stops with an error if a recomputed number disagrees with the runner's own `summary.json` (latency percentiles, correctness, per-persona next-action accuracy), if a run logged after Dec 7 was served by a model other than the one it names, or if its code was uncommitted.

## Where the numbers come from

Every run since Dec 8 records its commit (`8725932`, clean tree) and the model the provider reported serving each call. Judge and evaluator Critic: `gemini-3.5-flash-lite`. The Dec 3 runs requested `gemini-2.5-flash` as the judge, which Google has served with `gemini-3.5-flash-lite` since Dec 1, 2026.

| Paper | Result files (`results/…`) |
|---|---|
| Table I, Figs. 2–3 (A0–A3, `gemini-2.5-flash-lite`) | `single_turn/A{0,1,2,3}-single_turn_synth-gemini-2.5-flash-lite-2026-12-08T…` |
| Tables I–II, Fig. 3 (A3 before the Critic fix, Dec 3) | `single_turn/A3-single_turn_synth-2026-12-03T02-00-40-491cbe` |
| Table IV, Fig. 5 (Gemma 4 31B, gpt-oss-120b via Featherless) | `single_turn/A{0,2,3}-single_turn_synth-google-gemma-4-31B-it-2026-12-08T…`, `…-openai-gpt-oss-120b-2026-12-08T…` |
| Table III, Fig. 4 (memory, final code) | `trajectories/dec08-scripted-s1.{jsonl,summary.json}` |
| Table III (M2 before the fixes; intermediate run in Sec. V-C) | `trajectories/dec03-scripted-s1.*`, `trajectories/dec07-m2fix-s1.*` |
| Table III (hybrid retrieval) | `trajectories/dec08-hybrid-s1.*` |
| Table V, Fig. 6 | `quiz_sim/quiz-sim-s1.{summary.json,curves.csv}` |
| Benchmark and graph statistics | `data/benchmark/single_turn_synth.jsonl`, `data/concept_graph/dl_course.json` |

Exact run ids are pinned at the top of `scripts/make_report_assets.py`. Costs: Gemini tokens at the list prices pinned there (read Dec 8, 2026); open models at the per-call `usage.cost` Featherless returned, which the script cross-checks against Featherless's list prices.

## Reference check (Dec 7–8, 2026)

Verified against ACL Anthology, PMLR, arXiv, Project Euclid or the publisher: ALCE (2023.emnlp-main.398), RAGAs (2024.eacl-demo.16), MathDial (2023.findings-emnlp.372), Bridge (2024.naacl-long.120), Whisper (PMLR 202:28492–28518), Gemini 2.5 (arXiv:2507.06261), LearnLM (arXiv:2407.12687), MemGPT (arXiv:2310.08560), hallucination survey (ACM CSUR 55(12), doi:10.1145/3571730), Kasneci et al. (doi:10.1016/j.lindif.2023.102274), Lindley 1956 (doi:10.1214/aoms/1177728069), Bloom 1984 (doi:10.3102/0013189X013006004), Brier 1950 (Mon. Wea. Rev. 78). The remaining entries (RAG, DPR, BM25, RRF, Self-Refine, Reflexion, Self-RAG, generative agents, BKT, DKT, knowledge spaces, Vygotsky, MT-Bench judge, Efron & Tibshirani) are standard references carried over from the earlier draft, with venue and pages checked. Added Dec 8: Gemma 4 Technical Report (arXiv:2607.02770), gpt-oss-120b & gpt-oss-20b model card (arXiv:2508.10925), and three web pages read on Dec 8, 2026: Gemini Developer API pricing, Gemini deprecations (aistudio.google.com/docs) and Featherless (featherless.ai).
