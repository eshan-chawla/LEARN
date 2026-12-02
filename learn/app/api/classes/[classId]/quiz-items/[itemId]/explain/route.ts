import { withEditor } from '@/lib/graph-authoring/http';
import { bankResponse } from '@/lib/quiz-bank/http';
import { OPTION_FEEDBACK_MODEL } from '@/lib/quiz-bank/option-feedback';
import { explainItem } from '@/lib/quiz-bank/service';
import { createSupabaseQuizBankStore } from '@/lib/quiz-bank/supabase-store';
import { makeComplete } from '@/lib/tutor/app-deps';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type RouteContext = { params: Promise<{ classId: string; itemId: string }> };

/** Writes the missing "why this answer is wrong/right" feedback for one question's options. */
export async function POST(request: Request, { params }: RouteContext) {
  const { classId, itemId } = await params;
  const complete = makeComplete(OPTION_FEEDBACK_MODEL);
  return withEditor(request, classId, async ({ client }) =>
    bankResponse(await explainItem(createSupabaseQuizBankStore(client), (prompt) => complete(prompt, { json: true }), { classId, itemId }))
  );
}
