import { NextRequest, NextResponse } from 'next/server';
import { withMember } from '@/lib/quiz/http';
import { getAvailability } from '@/lib/quiz/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string }> };

/** Approved question counts per concept: { counts: { <conceptId>: n } }. */
export async function GET(request: NextRequest, { params }: RouteContext) {
  const { classId } = await params;
  return withMember(request, classId, async ({ quizStore }) => NextResponse.json(await getAvailability(quizStore, classId)));
}
