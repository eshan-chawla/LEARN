import { NextResponse } from 'next/server';
import { readJson, serviceResponse, withEditor } from '@/lib/graph-authoring/http';
import { createAuthoringTrigger } from '@/lib/graph-authoring/modal-authoring';
import { parseAiDraftRequest, startAiDraft } from '@/lib/graph-authoring/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string }> };

/**
 * Starts an AI-drafted graph from the class's lecture PDFs: { mode: 'new' | 'extend' }. Returns
 * the 'generating' draft right away; poll GET .../concept-graph until it is ready or failed.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const { classId } = await params;
  return withEditor(request, classId, async ({ store, client, userId }) => {
    const parsed = parseAiDraftRequest(await readJson(request));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const { data: klass } = await client.from('classes').select('name').eq('id', classId).maybeSingle();
    return serviceResponse(
      await startAiDraft(store, createAuthoringTrigger(), {
        classId,
        userId,
        mode: parsed.mode,
        course: typeof klass?.name === 'string' ? klass.name : '',
      }),
      202
    );
  });
}
