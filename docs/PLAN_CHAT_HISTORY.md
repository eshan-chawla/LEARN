# Plan: permanent chat history for students

Status: plan only, nothing built yet. Written Dec 2, 2026.

## The problem today

| Chat | Where it is stored | What the student loses |
|---|---|---|
| Tutor (Tutor page) | `learner_states.tutor_context.history`, trimmed to the **last 6 turns** (`STORED_HISTORY_TURNS` in `lib/tutor/session-store.ts`) | Everything older than the last 3 exchanges, and all of it on **Reset progress** |
| Ask AI (side panel on the book and video pages) | Browser `sessionStorage` (`smart-learn-ask-ai-session:<class>:<kind>:<id>` in `components/BookAskAIPanel.tsx`) | Everything when the tab closes, on signing in again, and on another device |

The 6-turn window is the tutor's short-term memory: the model sees it on every turn, and the evals depend on it. It stays as it is. The fix is a separate, permanent transcript.

## Goal

Every message a student sends, and every reply, is saved on the server for that student and class. It comes back on any device and after signing in again. Resetting the learner model no longer deletes chat history. Students can start a new conversation and reopen old ones.

## Data model (migration `11_CHAT_HISTORY.sql`, re-runnable)

```sql
chat_threads (
  id uuid PK, user_id uuid → users ON DELETE CASCADE, class_id uuid → classes ON DELETE CASCADE,
  kind text CHECK (kind IN ('tutor', 'ask_ai')),
  source_type text NULL CHECK (source_type IN ('book', 'recording')),  -- Ask AI only
  source_id uuid NULL,                                                  -- the book / recording
  title text,                                  -- first student message, trimmed to 80 chars
  created_at, updated_at, deleted_at timestamptz NULL                   -- soft delete
)
chat_messages (
  id bigserial PK, thread_id uuid → chat_threads ON DELETE CASCADE,
  user_id uuid, class_id uuid,                 -- denormalized for RLS and indexes
  role text CHECK (role IN ('student', 'assistant')),
  content text CHECK (length(content) <= 20000),
  metadata jsonb DEFAULT '{}'                  -- tutor: rationale, steps, action, sources; quiz context for "Discuss with tutor"
  created_at timestamptz
)
indexes: chat_threads(user_id, class_id, kind, updated_at DESC); chat_messages(thread_id, id)
```

**RLS:**
- A student can select and insert their own rows (`user_id = auth.uid() AND can_view_class(class_id)`), and can update only `title` and `deleted_at` on their own threads.
- Messages are append-only: there are no UPDATE or DELETE policies.
- Instructors can't read students' chats by default (see the decisions below).

## Write path

- **Tutor:** after a successful turn in `handleTutorTurn` (`lib/tutor/session-store.ts`), append the student message and the reply to the current tutor thread. The learner state is saved first.
  - If the transcript write fails, return the reply anyway with a warning, the same rule as `learner_events`.
  - `tutor_context` keeps the 6-turn window unchanged.
- **Ask AI:** after each answer, the book and video Ask AI routes append both messages to the thread for `(student, class, source)`. `BookAskAIPanel` drops `sessionStorage` for messages, keeping it only for the unsent draft, which is a per-device convenience.
- **The store layer:** a `ChatStore` with `appendMessages` and `listMessages`, following the `TutorStore` pattern, with an in-memory fake for tests.

## Read path

- `GET /api/tutor/[classId]` returns the current thread's latest 50 messages plus `hasMore`, instead of `tutor_context.history`.
- `GET /api/chats/[threadId]/messages?before=<id>&limit=50` loads older pages ("Load earlier messages").
- `GET /api/chats?classId=&kind=` lists a student's threads: title, last message time and message count.
- Ask AI panels load their source's thread when they open.

## UI

- **Tutor chat:** a "Conversations" drawer (New conversation, past threads by date, rename, delete) and "Load earlier messages" at the top of the chat.
- **"Reset progress"** resets the learner model only. "Delete conversation" is separate and asks for confirmation (soft delete).
- **A new thread** gets a fresh 6-turn tutor window. The learner model is per class, not per thread, so mastery carries over.

## Migration of existing data

On the first `GET` after deploy, if a student has no tutor thread but `tutor_context.history` has turns, create the thread and copy those turns in. Older history was never stored, so it can't be recovered. Ask AI `sessionStorage` history can be uploaded once from the browser the first time the panel opens after deploy, if it's still there.

## Privacy and limits

- Chats may contain personal or health information that students type in. Treat the tables as sensitive:
  - no instructor access by default
  - deleted when the user is deleted (CASCADE)
  - a student can delete a conversation; soft delete, purged after 30 days by a scheduled job
  - excluded from analytics exports
  - note it in the privacy text
- Cap each message at 20,000 characters and load at most 50 messages per request. Rate limits are unchanged (one write per turn).
- Research: `learner_events` stays the research log. Chats aren't used in evals unless students opt in.

## Decisions needed

1. **Threads:** one continuous tutor conversation per class (simpler), or multiple conversations with a list (recommended above)?
2. **Instructor visibility:** never (recommended), aggregate only (e.g. most-asked topics), or opt-in per student?
3. **Retention:** keep until the student deletes (recommended), or auto-delete after the term ends?

## Work and tests

| Step | Estimate |
|---|---|
| Migration 11 and SQL tests in a temporary Postgres: a student sees only their own rows, append-only, CASCADE on delete | 0.5 day |
| `ChatStore`, tutor write and read path, pagination route, and moving existing history over, with unit tests | 0.5 day |
| Ask AI routes and `BookAskAIPanel` on the server-side store | 0.5 day |
| Conversations drawer, "Load earlier messages", and separate Reset / Delete | 0.5 day |
| **Total** | **about 2 days**, one PR, with the full gate (`npm test`, `tsc`, `eslint`, `next build`) |

Manual step after merge: run `11_CHAT_HISTORY.sql` in the Supabase SQL Editor.
