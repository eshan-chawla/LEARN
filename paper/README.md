# Paper (IEEE conference format)

Build it with [tectonic](https://tectonic-typesetting.github.io/), which fetches LaTeX packages automatically:

```bash
cd paper && tectonic main.tex     # → main.pdf
```

**Section owners** (see `docs/WORKPLAN.md`): Eshan owns every section since Joao's handover on Nov 28. Joao built the systems that `04_experiments` measures (hybrid retrieval, the Critic, the trajectory evaluation, the analysis scripts), and the contributions statement credits that.

**Tables:** `04_experiments.tex` includes `tables/single_turn_ablation.tex` and `tables/memory_comparison.tex`, which `python analysis/make_all.py` regenerates. They currently hold **pilot** numbers (10 items, 2 personas). Re-run the script after the full experiments, and don't edit those files by hand.

**Rules:**
- Every number in the paper comes from a committed results file through `analysis/make_tables.py`.
- Red `\todo{}` marks stay until such a number exists.
- Figures are vector: TikZ in `figures/`, or matplotlib PDFs from `analysis/make_plots.py`.
