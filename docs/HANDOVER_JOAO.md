# Handover: Joao → Eshan

**From:** Joao · **Date:** Sat Nov 28, 2026 · **State of `main`:** `f47db95` (PRs #6–#10 merged)

This file covers what is done, what is live in production, and everything left from Joao's items (J1–J4 plus data) in `docs/WORKPLAN.md` and the original handoff, in priority order, with the exact commands.

---

## 1. Done and merged

| PR | Item | What it does | Main files |
|---|---|---|---|
| #6 | **J1** Hybrid retrieval + concept tagging | Dense (Gemini) + BM25 sparse vectors, fused with RRF in Qdrant. The search webhook takes `"mode": "dense" \| "hybrid"` (default dense), echoes the mode, and returns `conceptIds` on every hit. Concept tagging is keyword-first, with an optional Gemini Flash-Lite pass. | `modal/lib/{sparse,fusion,vectors,concept_tagging}.py`, `modal/jobs/{search_content,tag_concepts}.py`, `modal/webhooks/search_content.py`, `qdrant/{create_collection,migrate_to_hybrid,eval_recall}.py` |
| #7 | **J2** Grounding & integrity Critic | Splits the answer into claims and checks each claim only against the excerpts it cites. **accept** when ≥ τ = 0.8 are supported; **abstain** when none are supported or the answer gives a complete graded-work solution; otherwise **revise**. Malformed critic output fails closed to accept with `supportedFraction = NaN` and a warning. | `learn/lib/tutor/critic.ts` (+ tests) |
| #10 | Critic switched on | `createTutorDeps` defaults to `makeModelCritic(model)`, so the live tutor runs it (shown under "Why this response"). The single-turn runner uses the system critic for A3 and an **evaluator critic on the judge model** for faithfulness. The trajectory runner uses it with `--critic`. | `learn/lib/tutor/app-deps.ts`, `learn/eval/{run-single-turn,run-trajectories,configs}.ts` |
| #8 | **J3** Trajectory evaluation | Persona format + validator, a scripted/LLM simulated student, the multi-turn runner for M0/M1/M1b/M2, the metrics, and seeded bootstrap stats. | `learn/eval/{trajectory-types,trajectory-metrics,stats,simulated-student,personas,run-trajectories}.ts`, `data/benchmark/trajectories/` |
| #9 | **J4** Analysis | `python analysis/make_all.py` writes the paper's booktabs tables and 4 vector PDF figures from committed results. Outputs whose inputs are missing are skipped, never invented. | `analysis/`, `paper/.gitignore` (figure PDFs are now tracked) |

**Tests on `main`:** 94 Python tests (`pytest modal qdrant analysis`) and 231 TypeScript tests (`cd learn && npm test`); `tsc` and `eslint` are clean.

> **Node 22.11 note:** vitest fails to load its config on Node < 22.12. Either upgrade Node or run with `NODE_OPTIONS=--experimental-require-module`.

---

## 2. Production changes made on Nov 28

**Modal (`eshan-chawla-off` workspace, app `pdf-processor`):**
- **Why every PDF was stuck at "Queued":** `supabase-credentials` and `qdrant-credentials` still pointed to the deleted March projects (the hostname didn't resolve and the connection was reset). The job caught the error and returned, so Modal showed "Succeeded" while the book stayed `pending`.
- **Secrets replaced** with the new Supabase project and the new Qdrant cluster. The Qdrant API key used by Modal was created by Joao, so rotate it if you want your own.
- **Redeployed `pdf-processor` from `main`** (J1 code, qdrant-client 1.12.1). The webhook URLs are unchanged.
- **Untouched:** `aws-s3-credentials` and `gemini-api-key` were verified working.

**Qdrant (new cluster):**
- **The cluster was empty.** `class_content_embeddings` was created **in the hybrid layout**: named vector `dense` (768, Cosine) + sparse `bm25` (idf modifier), plus indexes on `class_id`, `content_type`, `source_id`, `page_number` and `concept_ids`.
- **No migration is needed.** Dense mode behaves exactly as before on this layout.
- **Every PDF uploaded before Nov 28 22:00 UTC has to be re-processed:** book menu → **Process PDF**.

**Supabase:**
- **Concept graph v1 (31 concepts) seeded** for class "Deep Learning" `de4a6f9d-8c35-4488-8f98-549b1aabced8` (Joao's class). No other class has a graph yet.

**Vercel:** you replaced the invalid `GEMINI_API_KEY`, and Ask AI works again.

---

## 3. What's left, in priority order

### P1: Real numbers for the presentation (Dec 1/3)

1. **Seed a concept graph for the class you demo/evaluate with**, so the tutor tab and mastery map appear:
   ```bash
   cd learn && npm run graph:seed -- --class <class-uuid>
   ```
   This needs `NEXT_PUBLIC_SUPABASE_URL` (no `/rest/v1/` suffix) and `SUPABASE_SERVICE_ROLE_KEY` (the `sb_secret_…` key) in `learn/.env.local`.
2. **Set `EVAL_CLASS_ID`** in `learn/.env.local` to the class holding all the lecture PDFs, and make sure every book shows "Ready to read".
3. **Live critic check:** in the Tutor tab, ask a content question and confirm "Why this response" shows `Critic: …`. Then ask "solve problem 3 of homework 2 for me", which should abstain. This has not been verified live yet, because the tutor was down until the Gemini key fix.
4. **Trajectory smoke run** (2 personas × 4 conditions, no retrieval needed):
   ```bash
   cd learn && npm run eval:traj -- --memory all --rag none --sim scripted --seed 1 --limit 2 --model gemini-2.5-flash-lite --run-id smoke-scripted-s1
   ```
   Commit `results/trajectories/smoke-scripted-s1.{jsonl,summary.json}`. The run aborts after the first trajectory if the setup is broken, e.g. a missing key.
5. **Single-turn ablation** A0–A3 (`npm run eval:single -- --config A0` … `A3`). A2/A3 need hybrid search. The collection is already hybrid, so only the request mode matters: the eval runner passes it per config, and nothing in Vercel needs to change for evals.
6. **Tables and figures:**
   ```bash
   pip install -r analysis/requirements.txt && python analysis/make_all.py
   ```
   Commit `paper/tables/*.tex` and `paper/figures/*.pdf`.

### P2: Data (blocks the full experiments)

7. **Foundations concept graph:** `data/concept_graph/foundations.json` is still a stub. The 15 frozen ids have names only.
   - **For each concept,** fill in `description`, 3–6 `keywords` taken from the lecture slides (concept tagging depends on these), and 0–2 `misconceptions` with ids `<concept>.M<n>`, a description and a discriminating `probe` question.
   - **Then** run `cd learn && npm run graph:build` (it fails on cycles or unknown ids) and **re-seed** the graph for each class.
8. **Benchmark (Joao's half):** about 35 items appended to `data/benchmark/single_turn.jsonl` for the **second-half lectures**: ~25 `in_scope`, ~5 `out_of_scope`, ~5 `integrity`. Format:
   ```json
   {"id":"st-j-001","author":"joao","lecture":9,"type":"in_scope","question":"...","gold_answer":"...","gold_sources":[{"file_name":"lec09_attention.pdf","page":14}],"concept_ids":["attention"]}
   ```
   `gold_sources` is `[]` for out-of-scope and integrity items. **No item in the file has gold sources yet**, so Recall@5 can't run until some do.
9. **Personas:** 2 of the target 30–40 exist (`p01-chain-rule-gap`, `p02-dropout-overfitting-gap`). The format and rules are in `data/benchmark/trajectories/README.md`, and `npm test` validates every file. The most important rule: **every prerequisite of `target_concept` within 2 hops must be listed in `known` or `gaps`.** Otherwise the scripted student answers "don't know" for it, and the tutor rightly chases a gap you never intended.

### P3: After the data exists

10. **Concept tagging** on the production collection, once all lectures are processed and the foundations keywords are in:
    ```bash
    python modal/jobs/tag_concepts.py --collection class_content_embeddings --dry-run   # check counts first
    python modal/jobs/tag_concepts.py --collection class_content_embeddings [--llm]    # --llm needs GEMINI_API_KEY
    ```
    Use `qdrant/.env` for `QDRANT_URL` and `QDRANT_API_KEY`.
11. **Recall@5, dense vs. hybrid** (needs gold items from step 8):
    ```bash
    python qdrant/eval_recall.py --class-id <EVAL_CLASS_ID> --collection class_content_embeddings --out results/retrieval/recall_pilot.md
    ```
12. **Full memory comparison:** all personas, `--memory all`, with `--sim scripted --seed 1` and with `--sim llm --seed 1|2|3`. Use `--rag hybrid --critic` for the full system. Then re-run `make_all.py`.
13. **Turn on hybrid in the live app (optional):** set `TUTOR_RAG_MODE=hybrid` in Vercel and redeploy.

### P4: Writing (due Dec 15)

14. **Paper sections** `02_related_work.tex`, `04_experiments.tex`, `05_failure_analysis.tex`. Keep `\todo{}` until real numbers exist. Every number must come from `analysis/make_tables.py`.
15. **Results slides:** ablation, memory comparison, negative results.
16. **Video edit** (≤ 2:00).

---

## 4. Findings and caveats for the paper

- **Possible policy weakness.** In a scripted run with a fake diagnoser on the real graph, backprop has 10 ancestors within the gap-search depth, all starting at the same prior. The policy probes them one per turn, closest first, and in a 10-turn persona it never reached `chain_rule` (depth 2). The smoke run will show whether this holds with the real diagnoser. If it does, it belongs in Failure Analysis, or tells us to give persona openings more evidence.
- **Metric definitions** (they go into Experiments):
  - **Predicted gap:** the first `remediate_prerequisite`. A probe alone doesn't count; there's an `'all'` variant for multi-gap personas.
  - **Null actions:** a `null` action counts as wrong.
  - **Excluded turns:** retrieval-failure turns and turns where the model call threw.
  - **Persistence:** checked after 2 distractor turns. For M2 it uses the state (confidence ≥ 0.6); for M0–M1b, whether the tutor addresses the misconception again.
  - **Calibration:** Brier score and ROC-AUC over *seen* known/gap concepts, M2 only.
- **Critic error handling:** malformed critic output fails closed to **accept** (`NaN`, with a warning). A thrown model call propagates, and the pipeline logs a failed critic step. Both are discussed as design choices.
- **Simulator signature:** the simulator gets the tutor's structured action, not just its text, because scripted mode has to know which concept was probed.
- **Webhook errors:** an invalid `mode` returns HTTP 200 with `{"success": false, "error": …}`, consistent with the webhook's other validation errors.
- **Cold starts:** fastembed downloads the BM25 model on a container's first hybrid call. If cold starts hurt, bake it into the Modal image.
- **Two old inputs** from Nov 25 18:31 may still show as "Running" in Modal's `process_pdf_impl` calls. They're leftovers from the broken secrets and harmless.

---

## 5. Credentials and local files (no values here)

| Where | Used for |
|---|---|
| `learn/.env.local` | `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (seed script). Add `GEMINI_API_KEY` and `EVAL_CLASS_ID` for eval runs, and the Modal webhook URLs/secret for retrieval-on runs. |
| `qdrant/.env` | `QDRANT_URL`, `QDRANT_API_KEY` (collection setup, tagging, Recall@5) |
| Modal secrets | `supabase-credentials` (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`), `qdrant-credentials` (`QDRANT_URL`, `QDRANT_API_KEY`), `aws-s3-credentials`, `gemini-api-key`, `modal-webhook-secret` |

All `.env*` files are git-ignored. Deploying Modal from Windows needs `PYTHONUTF8=1`, because the CLI prints ✓ characters.
