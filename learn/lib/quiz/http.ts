import { NextResponse } from 'next/server';
import { requireClassRole } from '@/lib/auth/class-role';
import { authenticate } from '@/lib/auth/route-auth';
import { createSupabaseQuizStore, type QuizStore } from '@/lib/quiz/store';
import type { TutorStore } from '@/lib/tutor/session-store';
import { createSupabaseTutorStore } from '@/lib/tutor/supabase-store';

/** Shared plumbing for /api/quiz/[classId]/* (class members; every query runs as the student). */
export interface QuizContext {
  quizStore: QuizStore;
  tutorStore: TutorStore;
  userId: string;
}

export async function withMember(
  request: Request,
  classId: string,
  handler: (context: QuizContext) => Promise<Response>
): Promise<Response> {
  try {
    const caller = await authenticate(request);
    if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const access = await requireClassRole(caller.client, classId, 'member');
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
    return await handler({
      quizStore: createSupabaseQuizStore(caller.client),
      tutorStore: createSupabaseTutorStore(caller.client),
      userId: caller.userId,
    });
  } catch (error) {
    console.error('Quiz error:', error);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
