'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ProfileMenu } from '@/components/ProfileMenu';
import { ConceptGraphWorkspace } from '@/components/graph-editor/ConceptGraphWorkspace';
import { useAuth } from '@/contexts/AuthContext';
import { parseClassRole, roleSatisfies, type ClassRole } from '@/lib/auth/class-role';
import { supabase } from '@/lib/supabase';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Instructor page for authoring a class's concept graph (owners and managers only). */
export default function ConceptGraphPage() {
  const auth = useAuth();
  const router = useRouter();
  const params = useParams();
  const slug = params?.slug as string;
  const [classInfo, setClassInfo] = useState<{ id: string; name: string } | null>(null);
  const [role, setRole] = useState<ClassRole | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!auth.loading && !auth.user) router.push('/signin');
  }, [auth.loading, auth.user, router]);

  useEffect(() => {
    if (!slug || !auth.user) return;
    void (async () => {
      const bySlug = await supabase.from('classes').select('id, name').eq('slug', slug).maybeSingle();
      const found =
        bySlug.data ??
        (UUID_PATTERN.test(slug) ? (await supabase.from('classes').select('id, name').eq('id', slug).maybeSingle()).data : null);
      if (!found) {
        setError('Class not found, or you are not a member of it.');
        return;
      }
      setClassInfo(found);
      const { data, error: roleError } = await supabase.rpc('get_class_role', { target_class_id: found.id });
      if (roleError) setError('Could not check your role in this class.');
      else setRole(parseClassRole(data));
    })();
  }, [slug, auth.user]);

  const getAccessToken = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  }, []);

  const canEdit = roleSatisfies(role, 'editor');

  return (
    <div className="min-h-screen bg-[linear-gradient(180deg,_#f8fafc_0%,_#f3f4f6_48%,_#f8fafc_100%)]">
      <header className="border-b border-stone-200/80 bg-stone-50/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-4">
            <Link
              href={`/dashboard/class/${slug}`}
              aria-label="Back to class"
              className="rounded-full border border-stone-300 bg-white p-2 text-stone-600 transition-colors hover:bg-stone-100 hover:text-slate-900"
            >
              <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </Link>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.24em] text-sky-700">Concept graph</p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">{classInfo?.name ?? 'Loading…'}</h1>
            </div>
          </div>
          <ProfileMenu />
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {error && <p className="text-sm text-rose-700">{error}</p>}
        {classInfo && role !== null && !canEdit && (
          <p className="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-700">
            Only class owners and managers can edit the concept graph.{' '}
            <Link href={`/dashboard/class/${slug}/tutor`} className="text-sky-700 hover:underline">
              Open the Tutor
            </Link>{' '}
            to see your mastery map.
          </p>
        )}
        {classInfo && canEdit && <ConceptGraphWorkspace classId={classInfo.id} className={classInfo.name} getAccessToken={getAccessToken} />}
      </main>
    </div>
  );
}
