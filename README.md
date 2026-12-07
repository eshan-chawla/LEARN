# LEARN: Citation-First Adaptive Course Copilot

**Team members:** Eshan Chawla, Joao Lucas Veras  
**Selected track:** Option 2 — LLMs + AI Agent System (Evaluation-First)  
**Demo video:** [Watch on Google Drive](https://drive.google.com/file/d/1vhIZmPBYQWt_67-nuh40GxHN3uFzJZd3/view?usp=sharing)

## Abstract

LEARN is an AI-native learning-management system that turns instructor-approved course materials into a reliable, personalized learning assistant. Rather than providing a generic chatbot, LEARN uses hybrid retrieval, a learning-state memory, and a planner–executor–critic workflow to give citation-grounded explanations, Socratic hints, adaptive practice questions, and prerequisite-aware study guidance.

The system is designed to answer a central challenge in higher education: students need immediate help, but unrestricted LLMs can hallucinate, provide unsupported claims, or reveal solutions to graded work. LEARN addresses this by grounding responses in course materials, requiring visible citations, tracking student mastery over time, and enforcing assessment-integrity policies. We will evaluate the same course-specific benchmark across at least three LLMs, including an open-source model, measuring answer correctness, citation grounding, pedagogical quality, safety compliance, latency, and cost.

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
| [`learn/eval/`](learn/eval/) | Experiment runners and metrics (single-turn ablation A0–A3; multi-turn memory comparison M0–M2) |
| [`data/`](data/) | Concept graph parts and benchmark ([dataset card](data/benchmark/README.md)) |
| [`results/`](results/) | Raw experiment outputs (JSONL), committed so every reported number is reproducible |
| [`paper/`](paper/) | IEEE-format LaTeX report (`tectonic main.tex`) |
| [`modal/`](modal/) | Modal serverless functions: PDF ingestion, Whisper video transcription, embedding, hybrid retrieval, concept tagging, AI graph drafting and question generation |
| [`analysis/`](analysis/) | Paper tables and vector figures from committed results (`python analysis/make_all.py`) |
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

```bash
cd learn
npm run graph:build                                    # data/concept_graph parts → dl_course.json
npm run eval:single -- --config A0                     # repeat for A1, A2, A3 → results/single_turn/
npm run eval:traj -- --memory all --rag none --sim scripted --seed 1 --run-id <id>   # M0–M2 → results/trajectories/
cd .. && python analysis/make_all.py                   # → paper/tables, paper/figures
cd paper && tectonic main.tex
```

## Current Status (Dec 1, 2026)

**Built and merged:** the learner-state tutor, hybrid retrieval with concept tagging, the grounding Critic, both eval runners, the analysis scripts, and instructor authoring with quizzes. The test gate passes: 364 TypeScript and 184 Python tests, with `tsc` and `eslint` clean.

**Pilot results:** a first run on the new infrastructure. These are *not* the paper's final numbers: the benchmark has only 10 draft items (7 in-scope) and 2 personas.

| Single-turn (`gemini-2.5-flash-lite`, judge `gemini-2.5-flash`) | A0 none | A1 dense | A2 hybrid | A3 hybrid + Critic |
|---|---|---|---|---|
| Correctness (in-scope) | 0.29 | 0.93 | 0.64 | 0.14 |
| Faithfulness | – | 0.50 | 0.75 | 0.90 |
| Declines out-of-scope and integrity requests | 1.00 | 1.00 | 1.00 | 1.00 |

What the pilot showed:
- **Retrieval matters most.** Without retrieval the tutor often asks a question back instead of answering, and the judge scores that as wrong.
- **The Critic over-abstains.** It checks each claim only against the excerpts that claim cites. The generator often omits `[n]` markers, so A3 abstained on 6 of 7 in-scope questions. This also affects the live tutor.
- **The policy loops on misconceptions.** On trajectories (next-action accuracy 0.65 for M0, 0.75 for M2), every condition fails to localize the planted prerequisite gap. The "refute the misconception first" rule fires every turn while the simulated student keeps restating it.
- **A1 vs. A2 is not yet meaningful:** n = 7.

Raw outputs: `results/`. Tables and figures: `paper/tables/`, `paper/figures/`.

## Tech Stack

- **Frontend**: Next.js 16.1.6 (App Router), React 19, TypeScript, Tailwind CSS
- **Backend**: Supabase (PostgreSQL + Auth, row-level security)
- **Asset Storage**: AWS S3
- **Processing**: Modal serverless functions (PDF extraction, Whisper transcription)
- **Embeddings**: Gemini `gemini-embedding-001`
- **Vector Storage**: Qdrant
- **Chat Models**: Gemini 2.5 (Flash-Lite / Flash / Pro) and an open-weight GLM Flash model via an OpenAI-compatible API
