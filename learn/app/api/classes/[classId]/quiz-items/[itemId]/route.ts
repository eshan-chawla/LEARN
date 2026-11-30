import { readJson, withEditor } from '@/lib/graph-authoring/http';
import { bankResponse } from '@/lib/quiz-bank/http';
import { deleteItem, updateItem } from '@/lib/quiz-bank/service';
import { createSupabaseQuizBankStore } from '@/lib/quiz-bank/supabase-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string; itemId: string }> };

/** Edits a question and/or changes its status (pending / approved / rejected). */
export async function PATCH(request: Request, { params }: RouteContext) {
  const { classId, itemId } = await params;
  return withEditor(request, classId, async ({ client }) =>
    bankResponse(await updateItem(createSupabaseQuizBankStore(client), { classId, itemId, body: await readJson(request) }))
  );
}

export async function DELETE(request: Request, { params }: RouteContext) {
  const { classId, itemId } = await params;
  return withEditor(request, classId, async ({ client }) => bankResponse(await deleteItem(createSupabaseQuizBankStore(client), classId, itemId)));
}
