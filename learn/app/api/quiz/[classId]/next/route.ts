import { NextRequest, NextResponse } from 'next/server';
import { withMember } from '@/lib/quiz/http';
import { getNextQuestion } from '@/lib/quiz/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string }> };

/** Next question for a quiz session: ?session=<id>[&concept=<conceptId>]. { item: null } when done. */
export async function GET(request: NextRequest, { params }: RouteContext) {
  const { classId } = await params;
  return withMember(request, classId, async ({ quizStore, tutorStore, userId }) => {
    const search = request.nextUrl.searchParams;
    const result = await getNextQuestion(quizStore, tutorStore, {
      userId,
      classId,
      sessionId: search.get('session'),
      conceptId: search.get('concept') || null,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ item: result.item });
  });
}
