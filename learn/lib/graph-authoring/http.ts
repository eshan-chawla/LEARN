import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireClassRole } from '@/lib/auth/class-role';
import { authenticate } from '@/lib/auth/route-auth';
import type { GraphAuthoringStore, ServiceResult } from '@/lib/graph-authoring/service';
import { createSupabaseAuthoringStore } from '@/lib/graph-authoring/supabase-store';

/** Shared plumbing for the /api/classes/[classId]/concept-graph routes (editors only). */
export interface EditorContext {
  store: GraphAuthoringStore;
  client: SupabaseClient;
  userId: string;
}

export async function withEditor(
  request: Request,
  classId: string,
  handler: (context: EditorContext) => Promise<Response>
): Promise<Response> {
  try {
    const caller = await authenticate(request);
    if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const access = await requireClassRole(caller.client, classId, 'editor');
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
    return await handler({ store: createSupabaseAuthoringStore(caller.client), client: caller.client, userId: caller.userId });
  } catch (error) {
    console.error('Concept graph authoring error:', error);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}

export function serviceResponse<T extends object>(result: ServiceResult<T>, successStatus = 200): Response {
  if (!result.ok) {
    return NextResponse.json({ error: result.error, ...(result.issues ? { issues: result.issues } : {}) }, { status: result.status });
  }
  const body: Record<string, unknown> = { ...result };
  delete body.ok;
  return NextResponse.json(body, { status: successStatus });
}

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => null);
}
