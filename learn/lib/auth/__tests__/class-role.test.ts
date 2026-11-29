import { describe, expect, it, vi } from 'vitest';
import { parseClassRole, requireClassRole, roleSatisfies } from '@/lib/auth/class-role';

function rpcClient(result: { data: unknown; error: { message: string } | null }) {
  return { rpc: vi.fn(async () => result) } as unknown as Parameters<typeof requireClassRole>[0] & { rpc: ReturnType<typeof vi.fn> };
}

describe('class roles', () => {
  it('parses only known roles', () => {
    expect(parseClassRole('manager')).toBe('manager');
    expect(parseClassRole('admin')).toBeNull();
    expect(parseClassRole(null)).toBeNull();
  });

  it('treats owners and managers as editors and everyone with a role as a member', () => {
    expect(roleSatisfies('owner', 'editor')).toBe(true);
    expect(roleSatisfies('manager', 'editor')).toBe(true);
    expect(roleSatisfies('student', 'editor')).toBe(false);
    expect(roleSatisfies('student', 'member')).toBe(true);
    expect(roleSatisfies(null, 'member')).toBe(false);
  });
});

describe('requireClassRole', () => {
  it('asks get_class_role for the class and allows editors', async () => {
    const client = rpcClient({ data: 'manager', error: null });
    expect(await requireClassRole(client, 'class-1', 'editor')).toEqual({ ok: true, role: 'manager' });
    expect(client.rpc).toHaveBeenCalledWith('get_class_role', { target_class_id: 'class-1' });
  });

  it('returns 403 for students on editor actions and for non-members', async () => {
    expect(await requireClassRole(rpcClient({ data: 'student', error: null }), 'c', 'editor')).toMatchObject({ ok: false, status: 403 });
    expect(await requireClassRole(rpcClient({ data: null, error: null }), 'c', 'member')).toMatchObject({ ok: false, status: 403 });
  });

  it('returns 500 when the role check itself fails', async () => {
    expect(await requireClassRole(rpcClient({ data: null, error: { message: 'boom' } }), 'c', 'member')).toMatchObject({
      ok: false,
      status: 500,
    });
  });
});
