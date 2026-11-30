import { readJson, withEditor } from '@/lib/graph-authoring/http';
import { bankResponse } from '@/lib/quiz-bank/http';
import { bulkSetStatus } from '@/lib/quiz-bank/service';
import { createSupabaseQuizBankStore } from '@/lib/quiz-bank/supabase-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string }> };

/** Sets the status of many questions at once: { ids: [...], status }. */
export async function POST(request: Request, { params }: RouteContext) {
  const { classId } = await params;
  return withEditor(request, classId, async ({ client }) =>
    bankResponse(await bulkSetStatus(createSupabaseQuizBankStore(client), { classId, body: await readJson(request) }))
  );
}
