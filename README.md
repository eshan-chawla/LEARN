# LEARN: Grounded, Integrity-Aware Course Tutoring with a Structured Learner State

**Team members:** Eshan Chawla, Joao Lucas Veras  
**Selected track:** Option 2 — LLMs + AI Agent System (Evaluation-First)  
**Final report:** [`paper/LEARN_final_report.pdf`](paper/LEARN_final_report.pdf) (IEEE format; source and build steps in [`paper/`](paper/))  
**Demo video:** [Watch on Google Drive](https://drive.google.com/file/d/1vhIZmPBYQWt_67-nuh40GxHN3uFzJZd3/view?usp=sharing)

## Abstract

Students increasingly ask general-purpose chatbots for course help, but these assistants cite nothing a student can check, will write up graded work on request, and do not know which prerequisite a particular student is missing. LEARN is a tutor for a graduate deep-learning course (CMPE 258) that answers from the instructor's slides with checkable citations, refuses graded work, and looks for the prerequisite a struggling student lacks. It combines hybrid dense+BM25 retrieval, a claim-level grounding and integrity Critic, and a Bayesian Knowledge Tracing learner state over a 31-concept prerequisite graph whose policy chooses each tutoring move.

We evaluate it on a 56-item question benchmark with three tutor models (Gemini 2.5 Flash-Lite and the open-weight Gemma 4 31B and gpt-oss-120b), on 13 simulated students with planted prerequisite gaps, and in a 500-student quiz simulation. The report includes negative results: a Critic that relied on the model to copy citations refused 39 of 45 answerable questions, a keyword refusal metric hid integrity leaks that only one of three models catches as the Critic, and the learner state could not confirm a gap until a declared "I don't know" counted as evidence.

## Headline Results

All numbers come from [`paper/generated/numbers.json`](paper/generated/numbers.json), which [`paper/scripts/make_report_assets.py`](paper/scripts/make_report_assets.py) regenerates from the committed runs in [`results/`](results/). Judge and evaluator Critic: `gemini-3.5-flash-lite`.

**Single-turn ablation** (tutor `gemini-2.5-flash-lite`, 45 in-scope questions; paper Table I):

| | A0 no retrieval | A1 dense RAG | A2 hybrid RAG | A3 hybrid + Critic |
|---|---|---|---|---|
| In-scope correctness | 0.48 | 0.98 | 1.00 | 0.99 |
| Faithfulness (in-scope) | – | 0.88 | 0.88 | 0.98 |
| Recall@5 | – | 1.00 | 0.96 | 0.96 |

Without retrieval, Flash-Lite asks a question back instead of answering, which the judge scores as wrong. With the Critic, Flash-Lite blocked 4 of 5 graded-work leaks that the keyword metric counted as refusals.

**Tutor models** (paper Table IV; cost is the tutor's own calls per 1,000 turns; latency is the median per turn):

| Model | A2 correctness | A2 faithfulness | A2 US$ / 1k turns | A3 correctness | A3 faithfulness | A3 US$ / 1k turns | A3 latency |
|---|---|---|---|---|---|---|---|
| Gemini 2.5 Flash-Lite | 1.00 | 0.88 | 0.26 | 0.99 | 0.98 | 0.61 | 2.9 s |
| Gemma 4 31B (open) | 0.99 | 0.96 | 0.29 | 0.99 | 0.97 | 0.62 | 81 s* |
| gpt-oss-120b (open) | 1.00 | 0.33 | 0.59 | 0.73 | 0.77 | 2.09 | 16 s* |

\*Open models ran on a shared serverless host (Featherless), so their latency includes queueing. gpt-oss cites few of its sentences, so its own Critic refuses 9 answerable questions in A3. The LLM calls of every Dec 8 run, judge included, cost US$1.21.

**Learner state** (13 scripted personas × 10 turns, 11 with a planted gap; paper Table III):

| | M0 no memory | M1 raw history | M1b summary | M2 structured state | M2 before the fixes (Dec 3) | M2 + hybrid retrieval |
|---|---|---|---|---|---|---|
| Planted gap probed (of 11) | 2 | 1 | 1 | 8 | 7 | 8 |
| Planted gap remediated (of 11) | 0 | 0 | 0 | 4 | 0 | 6 |
| False misconception alarms | 1 | 5 | 9 | 1 | 1 | 1 |

**Quiz simulation** (500 students, paper Table V): after 20 answers, the concept LEARN recommends next is truly ready to learn for 0.67 of students, against 0.34 for course order and 0.37 for random order.

## Core Contribution: State-Conditioned Tutoring

LEARN keeps a **structured learner state** S_t for each student over a course prerequisite graph (`data/concept_graph/dl_course.json`, 31 concepts). Each concept carries:
- mastery p_c, updated with Bayesian Knowledge Tracing;
- status: unknown, learning, mastered or misconception;
- active misconceptions, with confidence and the turns that showed them;
- observation counts.

Each turn runs **diagnose → update S_t → policy → state-conditioned retrieval → generate → grounding critic**. The policy:
- probes the prerequisite with maximum expected information gain;
- localizes the root-cause gap instead of remediating everything;
- refutes active misconceptions with a discriminating probe;
- advances only within the zone of proximal development.

The whole loop is one headless function (`learn/lib/tutor/pipeline.ts`). The app route and the experiments call it with ablation flags:
- `rag`: none, dense or hybrid
- `critic`: on or off
- `memory`: none, raw, summary or structured

## Instructor Authoring and Student Quizzes

The graph and the evidence behind the learner state no longer have to come from a JSON file and the chat alone:
- **Concept-graph editor** (Class → **Concept graph**, owners and managers only): edit concepts, prerequisites, keywords and misconceptions with live validation and a DAG preview. Save drafts, compare a draft with the live graph, publish atomically as a new version, and restore any old version. JSON import and export keep the repo workflow.
- **Draft with AI:** a Modal job reads the class's lecture PDFs and proposes a graph in three passes (per-lecture concepts → global merge → prerequisite edges with a confidence). It drops ungrounded keywords and breaks cycles. Each concept links back to its source pages. Nothing publishes until the instructor reviews it. *Extend* mode keeps every existing concept id.
- **Question bank:** AI-drafted multiple-choice questions per concept, grounded in retrieved lecture pages. Wrong options are tagged with misconceptions. Instructors edit, approve or reject them, and students only ever see approved items.
- **Student quiz:** "Quiz me" on the mastery map (adaptive, by expected information gain) or on one concept. Answers are graded deterministically on the server and update the same BKT learner state as the tutor (`learner_events.source = 'quiz'`). The map shows newly mastered concepts and a new **ready to learn** state.

These are product features. The paper's experiments still load the frozen graph from `data/concept_graph/dl_course.json`, so the eval path is unchanged.

## Repository Layout

| Path | Purpose |
| --- | --- |
| [`learn/`](learn/) | Next.js 16 (App Router) web app: auth, classes, PDF/video upload, notes, Ask AI, **adaptive tutor + mastery map** (`/dashboard/class/<slug>/tutor`), **concept-graph editor** (`…/concepts`), quizzes |
| [`learn/lib/tutor/`](learn/lib/tutor/) | Learner-state engine (BKT, policy, diagnoser, conditioning), tutor pipeline, persistence, graph validation and diff |
| [`learn/lib/graph-authoring/`](learn/lib/graph-authoring/), [`quiz-bank/`](learn/lib/quiz-bank/), [`quiz/`](learn/lib/quiz/) | Draft/publish service, question bank, quiz selection and grading |
| [`learn/eval/`](learn/eval/) | Experiment runners and metrics: single-turn ablation A0–A3, memory comparison M0–M2, quiz simulation, run merging |
| [`data/`](data/) | Concept graph parts and benchmarks ([dataset card](data/benchmark/README.md)) |
| [`results/`](results/) | Raw experiment outputs (JSONL + summaries), committed so every reported number is reproducible |
| [`paper/`](paper/) | Final report: LaTeX source, the compiled PDF, and the script that regenerates every table, figure and number |
| [`modal/`](modal/) | Modal serverless functions: PDF ingestion, Whisper video transcription, embedding, hybrid retrieval, concept tagging, AI graph drafting and question generation |
| [`analysis/`](analysis/) | Pilot-era tables and figures (`python analysis/make_all.py` → `analysis/out/`); the final report uses `paper/scripts/` |
| [`qdrant/`](qdrant/) | Setup script for the shared `class_content_embeddings` vector collection |

## Getting Started

**Deploying from scratch** (accounts, every API key and env file, step by step): see **[`DEPLOY.md`](DEPLOY.md)**.

Quick start once the backing services exist:

```bash
cd learn
npm ci
cp .env.local.example .env.local   # fill in credentials (see DEPLOY.md §2)
npm run dev                        # http://localhost:3000
npm test                           # unit tests, no keys needed
```

## Reproducing Results

Rebuild the report from the committed runs (no API keys needed):

```bash
pip install -r analysis/requirements.txt               # numpy, matplotlib
python3 paper/scripts/make_report_assets.py            # → paper/generated, paper/figures
cd paper && tectonic -X compile main.tex
```

The script checks every recomputed number against the runners' own summaries, and that each run was served by the model it names on committed code. [`paper/README.md`](paper/README.md) maps each table and figure to its result files.

Re-run the experiments (needs the keys in [`DEPLOY.md`](DEPLOY.md); results go to `results/`):

```bash
cd learn
npm run eval:single -- --config A0 --bench single_turn_synth.jsonl          # A0 | A1 | A2 | A3; judge gemini-3.5-flash-lite
GLM_MODEL_ID=google/gemma-4-31B-it npm run eval:single -- --config A2 --bench single_turn_synth.jsonl --model glm-flash   # open model via an OpenAI-compatible host
npm run eval:traj -- --memory all --rag none --sim scripted --seed 1 --run-id <id>          # M0–M2
npm run eval:traj -- --memory none,structured --rag hybrid --sim scripted --seed 1 --run-id <id>   # with retrieval
npm run eval:quiz                                                            # quiz simulation, no model calls
```

A new run changes the report only after you pin its id at the top of `paper/scripts/make_report_assets.py`.

## Models and Environment

- **Tutor:** `gemini-2.5-flash-lite` by default (`ASK_AI_CHAT_MODEL`). Any OpenAI-compatible host can serve the `glm-flash` slot through `GLM_API_KEY`, `GLM_BASE_URL` and `GLM_MODEL_ID`; the paper used Featherless (`https://api.featherless.ai/v1`) with `google/gemma-4-31B-it` and `openai/gpt-oss-120b`.
- **Judge and evaluator Critic:** `gemini-3.5-flash-lite`.
- **Embeddings:** `gemini-embedding-001`, so retrieval needs a Gemini key even when the tutor is an open model.
- Google serves the deprecated `gemini-2.5-flash` and `gemini-2.5-pro` with `gemini-3.5-flash-lite` and `gemini-3.8-flash` since Dec 1, 2026; the eval runs log the model each response reports.
- Full setup: [`DEPLOY.md`](DEPLOY.md).

## Team Contributions

- **Joao Lucas Veras:** hybrid retrieval, the grounding Critic, the trajectory evaluation and the original analysis scripts.
- **Eshan Chawla:** the learner-state tutor and policy, the web application, instructor authoring and quizzes, the synthetic benchmarks, the citation-attribution and learner-state fixes, the model comparison and final experiments, and the report.

AI coding assistants were used for coding and editing; every number in the report is generated from the logged results.

## Tech Stack

- **Frontend**: Next.js 16.1.6 (App Router), React 19, TypeScript, Tailwind CSS
- **Backend**: Supabase (PostgreSQL + Auth, row-level security)
- **Asset Storage**: AWS S3
- **Processing**: Modal serverless functions (PDF extraction, Whisper transcription)
- **Embeddings**: Gemini `gemini-embedding-001`
- **Vector Storage**: Qdrant
- **Chat Models**: Gemini 2.5 Flash-Lite by default; open-weight models (e.g. Gemma 4, gpt-oss) through any OpenAI-compatible API
