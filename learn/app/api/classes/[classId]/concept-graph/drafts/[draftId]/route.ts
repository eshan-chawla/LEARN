import { readJson, serviceResponse, withEditor } from '@/lib/graph-authoring/http';
import { deleteDraft, getDraft, saveDraft } from '@/lib/graph-authoring/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string; draftId: string }> };

export async function GET(request: Request, { params }: RouteContext) {
  const { classId, draftId } = await params;
  return withEditor(request, classId, async ({ store }) => serviceResponse(await getDraft(store, classId, draftId)));
}

/** Saves the draft's spec. Body: { spec, expectedUpdatedAt }. 409 if it changed since it was loaded. */
export async function PUT(request: Request, { params }: RouteContext) {
  const { classId, draftId } = await params;
  return withEditor(request, classId, async ({ store }) => {
    const body = (await readJson(request)) as { spec?: unknown; expectedUpdatedAt?: unknown } | null;
    return serviceResponse(
      await saveDraft(store, { classId, draftId, spec: body?.spec, expectedUpdatedAt: body?.expectedUpdatedAt })
    );
  });
}

export async function DELETE(request: Request, { params }: RouteContext) {
  const { classId, draftId } = await params;
  return withEditor(request, classId, async ({ store }) => serviceResponse(await deleteDraft(store, classId, draftId)));
}
