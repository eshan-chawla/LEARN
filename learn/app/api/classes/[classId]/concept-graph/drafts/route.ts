import { NextResponse } from 'next/server';
import { readJson, serviceResponse, withEditor } from '@/lib/graph-authoring/http';
import { createDraft, parseCreateDraftRequest } from '@/lib/graph-authoring/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string }> };

/** Starts a draft from the active graph, an older version, an empty graph, or imported JSON. */
export async function POST(request: Request, { params }: RouteContext) {
  const { classId } = await params;
  return withEditor(request, classId, async ({ store, userId }) => {
    const parsed = parseCreateDraftRequest(await readJson(request));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    return serviceResponse(await createDraft(store, { classId, userId, from: parsed.from }), 201);
  });
}
