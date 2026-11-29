import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseClient } from '@/lib/supabase';

export interface AuthenticatedCaller {
  /** Carries the caller's JWT, so every query runs under RLS as that user. */
  client: SupabaseClient;
  userId: string;
}

/** The token from an `Authorization: Bearer <jwt>` header, or '' if there is none. */
export function bearerToken(header: string | null): string {
  return header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
}

/** Resolves the caller from the bearer token; null when it is missing or invalid. */
export async function authenticate(request: Request): Promise<AuthenticatedCaller | null> {
  const token = bearerToken(request.headers.get('authorization'));
  if (!token) return null;
  const client = createSupabaseClient(token);
  const { data, error } = await client.auth.getUser(token);
  return error || !data.user ? null : { client, userId: data.user.id };
}
