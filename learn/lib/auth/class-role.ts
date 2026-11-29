import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Per-class roles (user_class.role, plus the class creator who is always 'owner'). Editors are
 * owners and managers, matching can_edit_class() in supabase/04_REPLACE_USER_CLASS_ROLES.sql.
 */
export type ClassRole = 'owner' | 'manager' | 'student';
export type RequiredAccess = 'member' | 'editor';

export function parseClassRole(value: unknown): ClassRole | null {
  return value === 'owner' || value === 'manager' || value === 'student' ? value : null;
}

export function roleSatisfies(role: ClassRole | null, required: RequiredAccess): boolean {
  if (!role) return false;
  return required === 'member' ? true : role === 'owner' || role === 'manager';
}

export type ClassAccess =
  | { ok: true; role: ClassRole }
  | { ok: false; status: 403 | 500; error: string };

/**
 * Checks the caller's role with get_class_role(), which reads auth.uid() from the client's JWT.
 * Pass a client created with the user's access token (never the service role: auth.uid() is
 * null there and every check would fail).
 */
export async function requireClassRole(
  client: Pick<SupabaseClient, 'rpc'>,
  classId: string,
  required: RequiredAccess
): Promise<ClassAccess> {
  const { data, error } = await client.rpc('get_class_role', { target_class_id: classId });
  if (error) return { ok: false, status: 500, error: 'Could not check your access to this class' };
  const role = parseClassRole(data);
  if (!roleSatisfies(role, required)) {
    return {
      ok: false,
      status: 403,
      error: required === 'editor' ? 'Only class owners and managers can do this' : 'You are not a member of this class',
    };
  }
  return { ok: true, role: role! };
}
