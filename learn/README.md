# Learn - Student Learning Aid Platform

> **Full deployment guide** (all accounts, API keys, env files, S3 CORS/IAM, Vercel): [`DEPLOY.md`](../DEPLOY.md) at the repo root.

A Next.js application that helps students organize their classes, upload PDFs with AI-powered processing, record lectures, process transcripts for retrieval, and take private markdown notes.

## Features

- **Class Management**: Create and organize multiple classes with slug-based URLs; owners and managers can edit, members can view
- **Content tab**: PDFs and lecture videos together in instructor-ordered sections
- **PDF Upload & Processing**: Upload PDFs that are processed into page-aware embeddings with rich metadata for retrieval
- **Video Transcript Processing**: Process uploaded class recordings into timestamped transcript embeddings for retrieval
- **Ask AI**: cited answers about a book or a recording
- **Adaptive Tutor + Mastery Map** (`/dashboard/class/<slug>/tutor`): the learner-state tutor (diagnose → state update → policy → retrieval → answer → grounding Critic), with "Why this response" shown for every turn
- **Concept-Graph Editor** (`/dashboard/class/<slug>/concepts`, editors only): drafts, live validation, diff, atomic publish, version history, JSON import/export, and **Draft with AI** from the lecture PDFs
- **Question Bank and Quizzes**: AI-drafted multiple-choice questions that the instructor approves; students take adaptive or per-concept quizzes that update their mastery map
- **Private Markdown Notes**: Take personal markdown notes for each class
- **Secure Authentication**: Email/password authentication with Supabase
- **Row-Level Security**: data is isolated per user and class; students reach quiz items only through RPCs that never return the answer

## Tech Stack

- **Frontend**: Next.js 16.1.6 (App Router), React 19, TypeScript, Tailwind CSS
- **Backend**: Supabase (PostgreSQL + Auth)
- **Asset Storage**: AWS S3
- **PDF Processing**: Modal serverless functions
- **Embeddings**: Gemini `gemini-embedding-001`
- **Vector Storage**: Qdrant

## Getting Started

### Prerequisites

- Node.js 22.12+ (vitest can't load its config on older versions)
- Supabase account
- Modal account (for PDF and video processing)
- Python 3.11+ (for Modal deployment)

### 1. Clone and Install

```bash
git clone <your-repo-url>
cd learn
npm install
```

### 2. Database Setup

Follow the complete guide in `supabase/README.md`:

1. Create a Supabase project
2. Run the SQL scripts in order:
   - `00_DELETE_EVERYTHING.sql` (if resetting)
   - `01_SETUP_EVERYTHING.sql` (database tables)
   - `06_LEARNER_STATE.sql` (concept graphs, learner states, events)
   - `07_GRAPH_AUTHORING.sql`, `08_QUIZ_GENERATION.sql` (graph drafts, publishing, question bank, quizzes)
   - `09_RECORDINGS_IN_SECTIONS.sql` (videos in Content-tab sections)

   02–05 only upgrade older databases; skip them on a fresh one.

### 3. Environment Variables

Copy `.env.local.example` to `.env.local`:

```bash
cp .env.local.example .env.local
```

Fill in your credentials:

```bash
# Supabase Configuration
NEXT_PUBLIC_SUPABASE_URL=your-supabase-project-url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key

# Ask AI Configuration
GEMINI_API_KEY=your-gemini-api-key
ASK_AI_CHAT_MODEL=gemini-2.5-flash-lite
GEMINI_CHAT_MODEL=gemini-2.5-flash-lite # optional legacy fallback

# Open-weight GLM model via an OpenAI-compatible endpoint (optional)
GLM_API_KEY=your-glm-api-key
GLM_MODEL_ID=your-glm-flash-model-id
GLM_BASE_URL=https://api.z.ai/api/paas/v4

# AWS S3 (PDF, video, transcript storage)
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=your-access-key-id
AWS_SECRET_ACCESS_KEY=your-secret-access-key
AWS_S3_RECORDINGS_BUCKET=your-bucket-name

# Modal Configuration (for PDF and video processing)
MODAL_WEBHOOK_URL=your-modal-webhook-url
MODAL_VIDEO_WEBHOOK_URL=your-modal-video-webhook-url
MODAL_WEBHOOK_SECRET=your-modal-webhook-secret
MODAL_RETRIEVAL_WEBHOOK_URL=your-modal-retrieval-webhook-url
MODAL_AUTHORING_WEBHOOK_URL=your-modal-authoring-webhook-url   # AI graph drafts + question generation

# Tutor and experiments
TUTOR_RAG_MODE=dense            # or hybrid
EVAL_CLASS_ID=class-uuid        # eval scripts only

# Qdrant Configuration (server-side routes)
QDRANT_URL=your-qdrant-url
QDRANT_API_KEY=your-qdrant-api-key
```

### 4. Deploy Processing to Modal

Follow the complete guide in `modal/DEPLOYMENT.md`:

```bash
# Install Modal
pip install modal

# Authenticate
modal token new

# Create secrets (see DEPLOYMENT.md for details)
modal secret create aws-s3-credentials AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... AWS_REGION=... AWS_S3_RECORDINGS_BUCKET=...
modal secret create gemini-api-key GEMINI_API_KEY=...
modal secret create supabase-credentials SUPABASE_URL=... SUPABASE_SERVICE_KEY=...
modal secret create qdrant-credentials QDRANT_URL=... QDRANT_API_KEY=...
modal secret create modal-webhook-secret MODAL_WEBHOOK_SECRET=...

# Deploy
modal deploy modal/app.py
```

After deployment, copy the four webhook URLs (PDF processing, video processing, retrieval, authoring) to your `.env.local`.

### 5. Run Development Server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to see the application.

## Project Structure

```
learn/
├── app/                              # Next.js App Router
│   ├── api/
│   │   ├── process-pdf/, process-video/   # start Modal ingestion
│   │   ├── books/…/ask-ai, recordings/…/ask-ai, retrieval/…
│   │   ├── tutor/[classId]/               # one tutor turn (learner state load → pipeline → save)
│   │   ├── classes/[classId]/concept-graph/   # graph, drafts, AI draft, publish (editors)
│   │   ├── classes/[classId]/quiz-items/      # question bank, generate, bulk approve (editors)
│   │   └── quiz/[classId]/                    # next question, answer (members)
│   ├── dashboard/class/[slug]/       # class page, tutor/, concepts/, book/, video/
│   └── signin/, signup/
├── components/                       # TutorPanel, MasteryMap, ConceptDagView, QuizPanel,
│                                     # graph-editor/, class-content/
├── lib/
│   ├── tutor/                        # learner state, policy, pipeline, Critic, graph validate/diff
│   ├── graph-authoring/, quiz-bank/, quiz/
│   ├── retrieval/, ask-ai/, auth/, class-content/
├── eval/                             # A0–A3 single-turn and M0–M2 trajectory runners
├── scripts/                          # graph:build, graph:seed
└── supabase/                         # SQL 00–09 + README
```

The Modal functions live in `../modal/` at the repo root, not inside `learn/`.

## How It Works

### PDF Processing Flow

1. User uploads PDF via dashboard
2. File is stored in S3 (`books/{class_id}/{filename}.pdf`)
3. Next.js API calls the Modal webhook with book metadata and a shared webhook secret
4. Modal function:
   - Downloads the PDF from S3
   - Extracts text page-by-page
   - Splits each page into chunks (500 words with 50 word overlap)
   - Generates embeddings using Gemini `gemini-embedding-001`
   - Stores vectors in a shared Qdrant collection with `class_id`, `content_type`, `file_name`, and `page_number`
   - Updates `books.processing_status` in Supabase

### Retrieval Flow

1. Client calls a Vercel retrieval route with the class ID and search query
2. Next.js verifies the user can access that class
3. Next.js forwards the request to the Modal retrieval webhook
4. Modal generates the query embedding with the same embedding model used for PDF ingestion
5. Modal searches Qdrant with a required `class_id` filter and optional content/source filters
6. Ranked chunks and metadata are returned back through the Next.js API route

### Video Processing Flow

1. User uploads an MP4 via the class recordings tab
2. File is stored in S3 (`videos/{class_id}/{filename}.mp4`)
3. Next.js API calls the Modal video webhook with recording metadata and a shared webhook secret
4. Modal function:
   - Downloads the video from S3
   - Transcribes it with Whisper on Modal
   - Groups transcript segments into timestamp-aware chunks
   - Generates embeddings using Gemini `gemini-embedding-001`
   - Stores vectors in the shared Qdrant collection with `class_id`, `content_type = video`, `file_name`, and `start_seconds` / `end_seconds`
   - Updates `recordings.processing_status` in Supabase

### Authentication

- Email/password authentication via Supabase Auth
- Server-side session management with cookies
- Protected routes with middleware

### Data Security

- Row Level Security (RLS) enabled on all tables
- Users can only access their own data
- Storage files organized by class ID
- Service role key used by Modal to update processing status

## Development

### Build

```bash
npm run build
```

### Test gate (run before every push)

```bash
npm test && npx tsc --noEmit && npx eslint lib app eval
```

## Deployment

### Next.js App

Deploy to Vercel (recommended):

```bash
vercel deploy
```

Or any Node.js hosting platform.

### Modal Function

Already deployed via `modal deploy` (see setup steps above).

## Learn More

- [Next.js Documentation](https://nextjs.org/docs)
- [Supabase Documentation](https://supabase.com/docs)
- [Modal Documentation](https://modal.com/docs)
- [Qdrant Documentation](https://qdrant.tech/documentation/)
