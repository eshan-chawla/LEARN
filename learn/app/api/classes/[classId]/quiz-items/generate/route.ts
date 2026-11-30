import { readJson, withEditor } from '@/lib/graph-authoring/http';
import { createAuthoringTrigger } from '@/lib/graph-authoring/modal-authoring';
import { bankResponse } from '@/lib/quiz-bank/http';
import { startGeneration } from '@/lib/quiz-bank/service';
import { createSupabaseQuizBankStore } from '@/lib/quiz-bank/supabase-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string }> };

/** Starts AI question generation: { conceptIds: [...], perConcept? }. Questions arrive as pending. */
export async function POST(request: Request, { params }: RouteContext) {
  const { classId } = await params;
  return withEditor(request, classId, async ({ client, userId }) =>
    bankResponse(
      await startGeneration(createSupabaseQuizBankStore(client), createAuthoringTrigger(), { classId, userId, body: await readJson(request) }),
      202
    )
  );
}
