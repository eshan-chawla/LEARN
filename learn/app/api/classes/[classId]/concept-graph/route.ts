import { NextResponse } from 'next/server';
import { withEditor } from '@/lib/graph-authoring/http';
import { getOverview } from '@/lib/graph-authoring/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ classId: string }> };

/** Active graph, published versions and open drafts, for the instructor editor. */
export async function GET(request: Request, { params }: RouteContext) {
  const { classId } = await params;
  return withEditor(request, classId, async ({ store }) => NextResponse.json(await getOverview(store, classId)));
}
