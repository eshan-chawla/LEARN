# Database Setup Scripts

## Quick Start

Run these SQL scripts in order in your **Supabase Dashboard → SQL Editor**:

| Order | File | Purpose |
|-------|------|---------|
| 0 | `00_DELETE_EVERYTHING.sql` | ⚠️ Optional — wipes all tables for a clean reset |
| 1 | `01_SETUP_EVERYTHING.sql` | ✅ Required — all tables, indexes, RLS policies |
| 2 | `02_ADD_USERS_TABLE_AND_TEACHER_ROLE.sql` | Apply on existing databases to add user profiles + teacher-gated class creation |
| 3 | `03_ADD_USER_CLASS_MEMBERSHIPS.sql` | Apply on existing databases to add class memberships |
| 4 | `04_REPLACE_USER_CLASS_ROLES.sql` | Apply on existing databases to replace boolean edit access with `owner` / `manager` / `student` roles |
| 5 | `05_NOTES_PER_USER_MARKDOWN.sql` | Apply on existing databases to convert shared class notes into per-user markdown notes |
| 6 | `06_LEARNER_STATE.sql` | Adds the structured learner model: versioned per-class concept graphs, per-student learner state, and an append-only tutor event log |
| 7 | `07_GRAPH_AUTHORING.sql` | Adds instructor graph authoring and quizzes: editor-only graph drafts with an atomic `publish_concept_graph()`, an instructor-approved multiple-choice question bank (students reach it only through `quiz_items_for_class()` / `check_quiz_answer()`), quiz attempts, and `learner_events.source`. Requires 06; safe to re-run |
| 8 | `08_QUIZ_GENERATION.sql` | Adds `quiz_generation_jobs` so the editor can track AI question generation (queued → running → completed/failed). Editors only. Requires 07; safe to re-run |
| 9 | `09_RECORDINGS_IN_SECTIONS.sql` | Lets videos live in sections next to PDFs (the class page's Content tab): adds `recordings.section_id` + `recordings.position`, sharing one order with `books` inside a section. Existing videos start Unassigned, after the unassigned PDFs. Safe to re-run |
| 10 | `10_QUIZ_FEEDBACK.sql` | Per-option quiz feedback: each option in `quiz_items.options` may carry `feedback` (why it is wrong or right), and `check_quiz_answer()` returns it as `option_feedback` after the student answers. No table changes. Requires 07; safe to re-run |

---

## Architecture

```
PDF files   → AWS S3  (books/{classId}/…)
Video files → AWS S3  (videos/{classId}/…)
Metadata    → Supabase Database (users, classes, user_class, recordings, books, notes tables)
```

Both asset types are uploaded directly from the browser to S3 via a pre-signed PUT URL from `/api/upload-asset`. The viewer fetches PDFs via a time-limited S3 pre-signed GET URL from `/api/books/[bookId]`.

---

## What Gets Created

### Tables (`01_SETUP_EVERYTHING.sql`)
- `classes` — Classes created by users
- `users` — App user profiles and roles, synced from `auth.users`
- `recordings` — Video recording metadata (video hosted on S3); `section_id` + `position` added in 09
- `books` — PDF metadata (PDF hosted on S3)
- `notes` — Private markdown notes per user per class
- `user_class` — User-to-class memberships with `owner` / `manager` / `student` roles

### Security
- Row Level Security (RLS) enabled on all tables
- Users can only read/write their own data
- Only users with `users.is_teacher = true` can create classes
- `user_class.role = 'owner'` can manage roles and transfer ownership
- `user_class.role = 'manager'` can edit class content and add/remove students
- `user_class.role = 'student'` is view-only access

---

## File Structure

```
supabase/
├── 00_DELETE_EVERYTHING.sql   ← ⚠️  Wipes everything (use to reset)
└── 01_SETUP_EVERYTHING.sql    ← ✅  Database tables + RLS policies
```

---

## Troubleshooting

### "relation already exists"
Run `00_DELETE_EVERYTHING.sql` first, then re-run `01_SETUP_EVERYTHING.sql`.

### "new row violates row-level security policy"
The Supabase session JWT is missing. Sign out and sign back in to refresh the session.

### PDF or video upload fails
Both go to AWS S3 via `/api/upload-asset`. Check that these env vars are set in `.env.local`:
- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `AWS_REGION` (e.g. `us-east-1`)
- `AWS_S3_RECORDINGS_BUCKET` (e.g. `learn-app-recordings-767398053131`)

---

**Need to start over?** Run `00_DELETE_EVERYTHING.sql` then `01_SETUP_EVERYTHING.sql` again.
