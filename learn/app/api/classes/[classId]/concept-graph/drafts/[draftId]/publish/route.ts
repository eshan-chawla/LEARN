import { serviceResponse, withEditor } from '@/lib/graph-authoring/http';
import { publishDraft } from '@/lib/graph-authoring/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string; draftId: string }> };

/** Validates the draft and makes it the class's active graph (a new version). */
export async function POST(request: Request, { params }: RouteContext) {
  const { classId, draftId } = await params;
  return withEditor(request, classId, async ({ store }) => serviceResponse(await publishDraft(store, classId, draftId)));
}
