import { NextResponse } from 'next/server';
import { readJson, withEditor } from '@/lib/graph-authoring/http';
import { bankResponse } from '@/lib/quiz-bank/http';
import { createItem, getBank } from '@/lib/quiz-bank/service';
import { createSupabaseQuizBankStore } from '@/lib/quiz-bank/supabase-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string }> };

/** The class's question bank (every status) and its recent AI generation runs. Editors only. */
export async function GET(request: Request, { params }: RouteContext) {
  const { classId } = await params;
  return withEditor(request, classId, async ({ client }) => NextResponse.json(await getBank(createSupabaseQuizBankStore(client), classId)));
}

/** Adds an instructor-written question (approved unless { status } says otherwise). */
export async function POST(request: Request, { params }: RouteContext) {
  const { classId } = await params;
  return withEditor(request, classId, async ({ client, userId }) =>
    bankResponse(await createItem(createSupabaseQuizBankStore(client), { classId, userId, body: await readJson(request) }), 201)
  );
}
