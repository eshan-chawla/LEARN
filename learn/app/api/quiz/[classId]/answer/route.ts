import { NextRequest, NextResponse } from 'next/server';
import { withMember } from '@/lib/quiz/http';
import { answerQuestion, parseAnswerRequest } from '@/lib/quiz/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string }> };

/** Grades one answer { itemId, chosenIndex, sessionId } and updates the learner model. */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const { classId } = await params;
  return withMember(request, classId, async ({ quizStore, tutorStore, userId }) => {
    const parsed = parseAnswerRequest(await request.json().catch(() => null));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const result = await answerQuestion(quizStore, tutorStore, { userId, classId, ...parsed.request });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    const body: Record<string, unknown> = { ...result };
    delete body.ok;
    return NextResponse.json(body);
  });
}
