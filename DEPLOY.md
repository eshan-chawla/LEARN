# Deploying and running LEARN

This is the complete guide from empty accounts to a working deployment, plus how to run the app, tests and experiments locally. Follow the sections in order the first time. Total time is about 1–1.5 hours.

```
Browser ──► Vercel (Next.js app + /api routes) ──► Supabase (Postgres + Auth, RLS)
   │                    │        └──────────────► Gemini / GLM (chat models)
   │ presigned PUT/GET  └──► Modal webhooks ──► S3 (download) → chunk → Gemini embeddings → Qdrant
   └──────────────► AWS S3                  └──► Qdrant search (retrieval) ◄── /api/tutor, Ask AI
```

> **Secrets.** Every key below goes only into `learn/.env.local`, `qdrant/.env`, Modal secrets, or Vercel environment variables. All of these are git-ignored or stored in the provider. Never commit them or paste them into chat or issues. If a key from the old deployment still exists, **revoke it** and create a new one.

---

## 1. Accounts and keys you need

| # | Service | Free tier? | What you get | Where it goes |
|---|---|---|---|---|
| 1 | **Supabase** (supabase.com) | yes | `Project URL`, `anon` key, `service_role` key (Project Settings → API) | `.env.local`, Vercel, Modal secret `supabase-credentials` |
| 2 | **AWS** (S3 + IAM) | 5 GB for 12 months | bucket name, region, IAM access key id and secret | `.env.local`, Vercel, Modal secret `aws-s3-credentials` |
| 3 | **Qdrant Cloud** (cloud.qdrant.io) | 1 GB cluster | cluster URL, API key | `qdrant/.env`, `.env.local`, Vercel, Modal secret `qdrant-credentials` |
| 4 | **Google AI Studio** (aistudio.google.com) | yes (rate-limited) | `GEMINI_API_KEY`, used for embeddings and chat | `.env.local`, Vercel, Modal secret `gemini-api-key` |
| 5 | **Modal** (modal.com) | monthly credits | CLI token (`modal token new`), 3 webhook URLs after deploy | URLs → `.env.local`, Vercel |
| 6 | **Vercel** (vercel.com) | Hobby | project connected to the GitHub repo | — |
| 7 | **OpenAI-compatible host** for open-weight models (Featherless, used for the paper; or Z.ai for GLM) | pay-as-you-go credits | API key, model id, base URL | `.env.local`, Vercel (optional: enables the `glm-flash` slot) |
| 8 | Webhook secret | — | random string: `openssl rand -hex 32` | `.env.local`, Vercel, Modal secret `modal-webhook-secret` |

---

## 2. Environment files

### `learn/.env.local` (the web app, eval scripts and seed script)

```bash
cd learn && cp .env.local.example .env.local
```

| Variable | Value | Needed for |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase Project URL | app (also at **build time**) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase `anon` key | app (also at build time) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase `service_role` key, **server only** | upload routes, `npm run graph:seed` |
| `GEMINI_API_KEY` | Google AI Studio key | Ask AI, tutor, eval |
| `ASK_AI_CHAT_MODEL` | `gemini-2.5-flash-lite` (default) / `gemini-2.5-flash` / `gemini-2.5-pro` / `glm-flash`. Google has served the deprecated `gemini-2.5-flash` with `gemini-3.5-flash-lite` and `gemini-2.5-pro` with `gemini-3.8-flash` since Dec 1, 2026 ([deprecations](https://aistudio.google.com/docs/deprecations)) | default chat model |
| `GEMINI_CHAT_MODEL` | optional legacy fallback | — |
| `GLM_API_KEY`, `GLM_MODEL_ID`, `GLM_BASE_URL` | credentials for any OpenAI-compatible host; base URL defaults to `https://api.z.ai/api/paas/v4`. The paper used `GLM_BASE_URL=https://api.featherless.ai/v1` with `GLM_MODEL_ID=google/gemma-4-31B-it` or `openai/gpt-oss-120b` | the `glm-flash` model only |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_RECORDINGS_BUCKET` | IAM user + bucket from §3.2 | PDF/video upload and viewing |
| `MODAL_WEBHOOK_URL` | `https://<workspace>--pdf-processor-process-pdf-webhook.modal.run` | PDF processing |
| `MODAL_VIDEO_WEBHOOK_URL` | `https://<workspace>--pdf-processor-process-video-webhook.modal.run` | video processing |
| `MODAL_RETRIEVAL_WEBHOOK_URL` | `https://<workspace>--pdf-processor-search-content-webhook.modal.run` | retrieval (Ask AI, tutor, eval) |
| `MODAL_AUTHORING_WEBHOOK_URL` | `https://<workspace>--pdf-processor-authoring-webhook.modal.run` | "Draft with AI" graphs and AI question generation in the concept-graph editor |
| `MODAL_WEBHOOK_SECRET` | the random string from §1 #8 | all Modal calls |
| `QDRANT_URL`, `QDRANT_API_KEY` | Qdrant cluster | app (structure queries) |
| `TUTOR_RAG_MODE` | `dense` (default) or `hybrid`. Hybrid retrieval is deployed and the collection is in the hybrid layout, so both work | `/api/tutor` |
| `EVAL_CLASS_ID` | UUID of the class holding the lecture PDFs (§3.7) | eval scripts only |
| `MODAL_RETRIEVAL_TIMEOUT_MS`, `ASK_AI_TIMEOUT_MS` | optional; defaults are 15000 and 25000 | per-call timeouts that keep one slow call inside the 60 s function limit |

### `qdrant/.env` (collection setup script)

```bash
cp qdrant/.env.example qdrant/.env   # QDRANT_URL, QDRANT_API_KEY
```

### Modal secrets (5, created with the CLI in §3.4)

| Secret name | Keys |
|---|---|
| `aws-s3-credentials` | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `AWS_S3_RECORDINGS_BUCKET` |
| `supabase-credentials` | `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (the `service_role` key) |
| `qdrant-credentials` | `QDRANT_URL`, `QDRANT_API_KEY` |
| `gemini-api-key` | `GEMINI_API_KEY` |
| `modal-webhook-secret` | `MODAL_WEBHOOK_SECRET` |

### Vercel

Add **every** variable from `learn/.env.local` except `EVAL_CLASS_ID` (Project → Settings → Environment Variables, for Production and Preview).

---

## 3. Deploy, step by step

### 3.1 Supabase (database + auth)
1. Create a project (free plan) and pick a region close to you.
2. **SQL Editor:** run `learn/supabase/01_SETUP_EVERYTHING.sql`, then `06_LEARNER_STATE.sql`, `07_GRAPH_AUTHORING.sql`, `08_QUIZ_GENERATION.sql` and `09_RECORDINGS_IN_SECTIONS.sql`, in that order. On a fresh database, scripts 02–05 are **not** needed, because they only upgrade older databases. 06–09 are safe to re-run; see `learn/supabase/README.md` for what each adds.
3. **Authentication → Providers:** enable Email.
4. **Authentication → URL Configuration:** set Site URL to `http://localhost:3000` for now. You'll add the Vercel URL in 3.5.
5. Copy the Project URL, `anon` key and `service_role` key into `.env.local`.
6. Free projects **pause after about 7 days without activity**. Open the dashboard and unpause before demos and grading.

### 3.2 AWS S3 (files)
1. Create a bucket, e.g. `learn-course-assets-<random>`, with **Block all public access ON**.
2. Bucket → Permissions → **CORS**. Browsers upload directly with presigned URLs, so uploads fail without this:
   ```json
   [
     {
       "AllowedOrigins": ["http://localhost:3000", "https://<your-app>.vercel.app"],
       "AllowedMethods": ["GET", "PUT", "HEAD"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3000
     }
   ]
   ```
3. IAM → Users → create `learn-app` with **no console access**. Attach this inline policy, then create an access key:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::<bucket-name>/*"
       }
     ]
   }
   ```

### 3.3 Qdrant Cloud (vectors)
1. Create a free cluster and an API key.
2. Fill `qdrant/.env`, then:
   ```bash
   python3 qdrant/create_collection.py
   ```
   Expected: the collection `class_content_embeddings` (768-d, cosine) with payload indexes `class_id`, `content_type`, `source_id`, `page_number`.
3. Create a **second** API key for Joao, so his development key can be revoked separately.

### 3.4 Modal (ingestion + retrieval webhooks)
```bash
pip install modal
modal token new
modal secret create aws-s3-credentials AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... AWS_REGION=us-east-1 AWS_S3_RECORDINGS_BUCKET=...
modal secret create supabase-credentials SUPABASE_URL=https://<project>.supabase.co SUPABASE_SERVICE_KEY=...
modal secret create qdrant-credentials QDRANT_URL=... QDRANT_API_KEY=...
modal secret create gemini-api-key GEMINI_API_KEY=...
modal secret create modal-webhook-secret MODAL_WEBHOOK_SECRET=...
modal deploy modal/app.py
```
- The deploy prints 4 webhook URLs (`...process-pdf-webhook`, `...process-video-webhook`, `...search-content-webhook`, `...authoring-webhook`). Copy them into `.env.local` and Vercel.
- The authoring webhook runs the AI graph draft and question generation as background Modal jobs (up to 15 minutes), because they don't fit in a 60 s Vercel function. Details: `modal/DEPLOYMENT.md`.
- Windows: set `PYTHONUTF8=1` before `modal deploy`, because the CLI prints ✓ characters.

### 3.5 Vercel (frontend + API)
1. New Project → import `eshan-chawla/LEARN` → **Root Directory: `learn`** (the framework is auto-detected as Next.js).
2. Add the environment variables (§2), then click Deploy.
3. Add the Vercel URL to **Supabase** Auth URL Configuration (Site URL + Redirect URLs) and to the **S3 CORS** `AllowedOrigins`.
4. The tutor route sets `maxDuration = 60`. If tutor replies time out on the Hobby plan, check Project → Settings → Functions.

### 3.6 GLM / open-weight check (optional, before using `glm-flash`)
The `glm-flash` slot calls any OpenAI-compatible host: Z.ai (the default `GLM_BASE_URL`), or e.g. Featherless with `GLM_BASE_URL=https://api.featherless.ai/v1` and a Hugging Face repo id as `GLM_MODEL_ID`.
```bash
curl -s "$GLM_BASE_URL/chat/completions" -H "Authorization: Bearer $GLM_API_KEY" -H 'Content-Type: application/json' \
  -d '{"model":"'"$GLM_MODEL_ID"'","messages":[{"role":"user","content":"Reply with {\"ok\":true}"}],"response_format":{"type":"json_object"}}'
```
- Expected: `choices[0].message.content` is JSON, and `usage` has token counts (Featherless pay-as-you-go also returns `usage.cost`, which the eval runners record).
- If the host rejects `response_format` (HTTP 400), set `GLM_JSON_MODE=off`: every tutor call would otherwise fail. The tutor's parsers accept fenced or plain JSON.
- Inline `<think>…</think>` reasoning is stripped before parsing. Reasoning models that return their reasoning in a separate field also work (gpt-oss-120b on Featherless did in the paper), but their reasoning tokens are billed as output and add latency.

### 3.7 First run: class, lectures, concept graph
1. Open the app, sign up, then in the Supabase SQL Editor run:
   ```sql
   update public.users set is_teacher = true where email = '<your sign-up email>';
   ```
2. Create the class (e.g. "Deep Learning") and upload the lecture PDFs.
3. Wait until each book shows **completed**: the `books.processing_status` column, or the badge in the UI.
4. Copy the class UUID (`select id, name from classes;`) into `EVAL_CLASS_ID`.
5. Give the class a concept graph, in one of two ways:
   - **In the app (any class owner or manager):** Class → **Concept graph** → import `data/concept_graph/dl_course.json`, or **Draft with AI** from the uploaded PDFs, review it, then **Publish**. For the research class, use AI drafting only in *extend* mode, so the 31 frozen concept ids are kept.
   - **From the CLI** (needs `SUPABASE_SERVICE_ROLE_KEY`):
     ```bash
     cd learn && npm run graph:seed -- --class <class-uuid>
     ```
     Expected: `Seeded concept graph v1 (31 concepts) for class <uuid>`.
6. Optional, for quizzes: in the editor's **Questions** tab, generate questions, then approve them. Students only ever see approved items.
7. Smoke test:
   - **Ask AI** on a book should give an answer with an `[n]` citation that opens the right page.
   - **Class → Tutor**: answer a check question wrongly. The concept should turn amber or red on the mastery map, and "Why this response" should show the decision and a `Critic: …` line.
   - **Quiz me** on the mastery map (if questions are approved): answers should change the map live.

---

## 4. Run locally

```bash
cd learn
npm ci
npm run dev                    # http://localhost:3000 (needs .env.local)
npm test                       # unit tests (no network, no keys needed)
npx tsc --noEmit && npx eslint lib app eval scripts components
```

Local development uses the same Supabase, S3, Qdrant and Modal services as production. There is no local emulator.

## 5. Experiments

```bash
cd learn
npm run graph:build                                   # merge data/concept_graph parts → dl_course.json
npm run eval:single -- --config A1 --bench single_turn_synth.jsonl --items st-s-001   # smoke test: one item
npm run eval:single -- --config A0 --bench single_turn_synth.jsonl [--model glm-flash]   # A0 | A1 | A2 | A3
npm run eval:traj -- --memory all --rag none --sim scripted --seed 1 --run-id <id>   # M0–M2 on all personas (--rag hybrid: E4)
npm run eval:quiz                                     # offline quiz simulation, no model calls
cd .. && pip install -r analysis/requirements.txt && python3 paper/scripts/make_report_assets.py   # → paper/generated, paper/figures
```

- Outputs go to `results/single_turn/<run-id>.jsonl` and `results/trajectories/<run-id>.jsonl`, each with a `.summary.json`. Commit them; the paper's numbers must come from these files. The report script reads the runs pinned at its top, so a new run changes the paper only when you pin it.
- `--model` takes `gemini-2.5-flash-lite` (default), `gemini-2.5-flash`, `gemini-2.5-pro` or `glm-flash`; an unknown id is an error. The judge defaults to `gemini-3.5-flash-lite` (`--judge-model`). For an open-weight model, set the model inline: `GLM_MODEL_ID=openai/gpt-oss-120b npm run eval:single -- --model glm-flash ...` (an inline variable wins over `.env.local`).
- Rows record tokens per stage and the model the provider reported serving each call; summaries record the resolved model id, the commit and whether the tree was dirty. Check `usage.system.servedModels` after a run: Google silently serves deprecated names with newer models. Commit your code before a run you intend to report.
- For a slow open-weight host, raise `ASK_AI_TIMEOUT_MS` (the paper used 120000 for Gemini and 180000 for Featherless). Model calls are retried up to 3 times on 429, 5xx and timeouts. Keep parallel runs few: seven at once tripped the Gemini project's spending-cap throttle.
- A2/A3 and `--rag hybrid` need the hybrid collection layout (already in place) and `EVAL_CLASS_ID`. A0 and `--rag none` need only `GEMINI_API_KEY`.
- Node 22.12 or newer is required (vitest can't load its config on older versions).

## 6. Troubleshooting

| Symptom | Likely cause |
|---|---|
| `npm run build` fails with "Missing Supabase environment variables" | the `NEXT_PUBLIC_SUPABASE_*` variables are not set at build time (Vercel env or `.env.local`) |
| Upload fails in the browser with a CORS error | the S3 CORS `AllowedOrigins` is missing your domain |
| Books stuck in `processing` | open Modal → app `pdf-processor` → logs; usually a wrong Modal secret name or value |
| Tutor returns 404 "No concept graph for this class" | run `npm run graph:seed -- --class <uuid>` |
| Tutor returns 409 | two tabs sent at once; resend |
| Retrieval step fails with "Hybrid retrieval was requested but the webhook did not serve it" | the deployed Modal app is older than the hybrid-retrieval code; redeploy `modal/app.py` from `main` |
| First hybrid request after a while times out | the container downloads the BM25 model on a cold start; retry, or bake the model into the Modal image |
| Tutor often replies "I can't give a well-supported answer…" to course questions | the Critic abstains when no claim is supported by the excerpts it cites. Citations are attributed in code since Dec 3; a model that cites rarely (gpt-oss-120b in the paper, Sec. V-F) still triggers it |
| Eval run prints "API key not valid" on every turn | `GEMINI_API_KEY` in `learn/.env.local` is stale; it is separate from the one in Vercel |
| "Draft with AI" or "Generate questions" does nothing | `MODAL_AUTHORING_WEBHOOK_URL` is missing, or 07/08 SQL hasn't been run |
| Every request fails after a week of inactivity | the Supabase project is paused; restore it in the dashboard |
