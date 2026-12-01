'use client';

import { ProfileMenu } from '@/components/ProfileMenu';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { formatDate, getErrorMessage } from '@/lib/utils';
import { ContentTab } from '@/components/class-content/ContentTab';
import Link from 'next/link';

interface Class {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
  user_id: string;
  slug?: string | null;
}

interface Note {
  id: string;
  class_id: string;
  user_id: string;
  content: string | null;
  updated_at: string;
}

type ClassRole = 'owner' | 'manager' | 'student';

interface ClassMember {
  user_id: string;
  email: string;
  name: string;
  role: ClassRole;
  created_at: string;
}

type TabType = 'content' | 'notes' | 'students';

const memberRoleStyles: Record<ClassRole, { label: string; className: string }> = {
  owner: {
    label: 'Owner',
    className: 'bg-amber-100 text-amber-800',
  },
  manager: {
    label: 'Manager',
    className: 'bg-sky-100 text-sky-700',
  },
  student: {
    label: 'Student',
    className: 'bg-stone-100 text-stone-700',
  },
};

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export default function ClassPage() {
  const auth = useAuth();
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const slug = params?.slug as string;

  const [classData, setClassData] = useState<Class | null>(null);
  const [activeTab, setActiveTab] = useState<TabType>('content');
  const [loading, setLoading] = useState(true);
  const [classRole, setClassRole] = useState<ClassRole | null>(null);

  const [currentNote, setCurrentNote] = useState<Note | null>(null);
  const [noteContent, setNoteContent] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [members, setMembers] = useState<ClassMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [memberEmail, setMemberEmail] = useState('');
  const [memberError, setMemberError] = useState<string | null>(null);
  const [addingMember, setAddingMember] = useState(false);
  const [updatingMemberId, setUpdatingMemberId] = useState<string | null>(null);
  const [memberMenu, setMemberMenu] = useState<{ memberId: string; top: number; left: number } | null>(null);
  const [transferOwnershipTarget, setTransferOwnershipTarget] = useState<ClassMember | null>(null);
  const [transferOwnershipEmail, setTransferOwnershipEmail] = useState('');
  const [transferOwnershipError, setTransferOwnershipError] = useState<string | null>(null);

  const accessTokenRef = useRef<string | null>(null);
  const memberMenuRef = useRef<HTMLDivElement | null>(null);
  const noteContentRef = useRef('');
  const currentNoteContentRef = useRef('');
  const classIdRef = useRef<string | null>(null);
  const canUseNotesRef = useRef(false);
  const canEditClass = classRole === 'owner' || classRole === 'manager';
  const isOwner = classRole === 'owner';
  const canUseNotes = classRole !== null;

  useEffect(() => {
    if (!auth.loading && !auth.user) {
      router.push('/signin');
    }
  }, [auth.loading, auth.user, router]);

  useEffect(() => {
    const requestedTab = searchParams.get('tab');
    if (!requestedTab) return;

    if (requestedTab === 'content' || requestedTab === 'recordings' || requestedTab === 'books') {
      // Books and recordings were merged into one Content tab; old links still land there.
      setActiveTab('content');
      return;
    }

    if (requestedTab === 'notes') {
      setActiveTab('notes');
      return;
    }

    if (requestedTab === 'students' && canEditClass) {
      setActiveTab('students');
    }
  }, [searchParams, canEditClass]);

  useEffect(() => {
    const loadSession = async () => {
      const { data } = await supabase.auth.getSession();
      accessTokenRef.current = data.session?.access_token || null;
    };

    void loadSession();

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      accessTokenRef.current = session?.access_token || null;
    });

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const loadClass = async () => {
      if (!auth.user || !slug) return;

      try {
        setLoading(true);

        let { data, error } = await supabase
          .from('classes')
          .select('*')
          .eq('slug', slug)
          .maybeSingle();

        if (!data && !error && isUuid(slug)) {
          const fallback = await supabase
            .from('classes')
            .select('*')
            .eq('id', slug)
            .single();

          data = fallback.data;
          error = fallback.error;
        }

        if (error) throw error;
        if (!data) throw new Error('Class not found');

        setClassData(data);
      } catch (error: unknown) {
        const message = getErrorMessage(error, 'Class not found');
        console.error('Error loading class:', error);
        console.error('Error details:', message);
        alert('Class not found. Redirecting to dashboard...');
        router.push('/dashboard');
      } finally {
        setLoading(false);
      }
    };

    void loadClass();
  }, [auth.user, slug, router]);

  useEffect(() => {
    const loadClassData = async () => {
      if (!classData || !auth.user) return;

      try {
        const nextRole: ClassRole = classData.user_id === auth.user.id
          ? 'owner'
          : await (async () => {
            const { data: roleData, error: roleError } = await supabase.rpc('get_class_role', {
              target_class_id: classData.id,
            });

            if (roleError) throw roleError;

            if (roleData === 'owner' || roleData === 'manager' || roleData === 'student') {
              return roleData;
            }

            throw new Error('Unauthorized to access this class');
          })();

        setClassRole(nextRole);
      } catch (error) {
        console.error('Error loading class data:', error);
      }
    };

    void loadClassData();
  }, [classData, auth.user]);

  useEffect(() => {
    noteContentRef.current = noteContent;
  }, [noteContent]);

  useEffect(() => {
    currentNoteContentRef.current = currentNote?.content || '';
  }, [currentNote]);

  useEffect(() => {
    classIdRef.current = classData?.id || null;
  }, [classData]);

  useEffect(() => {
    canUseNotesRef.current = canUseNotes;
  }, [canUseNotes]);

  useEffect(() => {
    if (!memberMenu) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target) return;

      if (memberMenuRef.current?.contains(target)) {
        return;
      }

      if (target.closest(`[data-member-menu-trigger="${memberMenu.memberId}"]`)) {
        return;
      }

      setMemberMenu(null);
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMemberMenu(null);
      }
    };

    const closeMenu = () => {
      setMemberMenu(null);
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [memberMenu]);

  useEffect(() => {
    const loadNote = async () => {
      if (!classData || !auth.user || activeTab !== 'notes') return;

      try {
        const { data, error } = await supabase
          .from('notes')
          .select('*')
          .eq('class_id', classData.id)
          .eq('user_id', auth.user.id)
          .maybeSingle();

        if (error) throw error;

        if (data) {
          setCurrentNote(data as Note);
          setNoteContent(data.content || '');
          setNoteError(null);
        } else {
          setCurrentNote({
            id: '',
            class_id: classData.id,
            user_id: auth.user.id,
            content: '',
            updated_at: new Date().toISOString(),
          });
          setNoteContent('');
          setNoteError(null);
        }
      } catch (error) {
        console.error('Error loading note:', error);
      }
    };

    void loadNote();
  }, [activeTab, classData, auth.user]);

  useEffect(() => {
    const loadMembers = async () => {
      if (!classData || !canEditClass || activeTab !== 'students') return;

      try {
        setMembersLoading(true);
        setMemberError(null);

        const { data, error } = await supabase.rpc('list_class_members', {
          target_class_id: classData.id,
        });

        if (error) throw error;
        setMembers((data || []) as ClassMember[]);
      } catch (error: unknown) {
        const message = getErrorMessage(error, 'Failed to load members');
        console.error('Error loading members:', error);
        setMemberError(message);
      } finally {
        setMembersLoading(false);
      }
    };

    void loadMembers();
  }, [classData, canEditClass, activeTab]);

  const loadMembers = async () => {
    if (!classData || !canEditClass) return;

    const { data, error } = await supabase.rpc('list_class_members', {
      target_class_id: classData.id,
    });

    if (error) throw error;
    setMembers((data || []) as ClassMember[]);
  };

  const handleAddMember = async () => {
    if (!classData || !canEditClass || !memberEmail.trim()) return;

    try {
      setAddingMember(true);
      setMemberError(null);

      const { error } = await supabase.rpc('add_user_to_class_by_email', {
        target_class_id: classData.id,
        target_email: memberEmail.trim(),
        target_role: 'student',
      });

      if (error) throw error;

      setMemberEmail('');
      await loadMembers();
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Failed to add user');
      console.error('Error adding member:', error);
      setMemberError(message);
    } finally {
      setAddingMember(false);
    }
  };

  const handleRemoveMember = async (member: ClassMember) => {
    if (!classData || !canEditClass) return;

    setMemberMenu(null);
    const confirmed = window.confirm(`Remove ${member.email} from this class?`);
    if (!confirmed) return;

    try {
      setUpdatingMemberId(member.user_id);
      setMemberError(null);

      const { data, error } = await supabase.rpc('remove_user_from_class', {
        target_class_id: classData.id,
        target_user_id: member.user_id,
      });

      if (error) throw error;
      if (!data) {
        throw new Error('User is not enrolled in this class');
      }

      await loadMembers();
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Failed to remove user');
      console.error('Error removing member:', error);
      setMemberError(message);
    } finally {
      setUpdatingMemberId(null);
    }
  };

  const handleChangeMemberRole = async (member: ClassMember, nextRole: Exclude<ClassRole, 'owner'>) => {
    if (!classData || !isOwner) return;

    try {
      setMemberMenu(null);
      setUpdatingMemberId(member.user_id);
      setMemberError(null);

      const { error } = await supabase.rpc('update_class_member_role', {
        target_class_id: classData.id,
        target_user_id: member.user_id,
        target_role: nextRole,
      });

      if (error) throw error;

      await loadMembers();
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Failed to update role');
      console.error('Error updating member role:', error);
      setMemberError(message);
    } finally {
      setUpdatingMemberId(null);
    }
  };

  const handleTransferOwnership = async () => {
    if (!classData || !isOwner || !transferOwnershipTarget) return;

    if (transferOwnershipEmail.trim().toLowerCase() !== transferOwnershipTarget.email.trim().toLowerCase()) {
      setTransferOwnershipError('Email confirmation does not match the selected member.');
      return;
    }

    if (!classData || !isOwner) return;

    try {
      setUpdatingMemberId(transferOwnershipTarget.user_id);
      setMemberError(null);
      setTransferOwnershipError(null);

      const token = accessTokenRef.current;
      if (!token) {
        throw new Error('No authentication token');
      }

      const response = await fetch(`/api/classes/${classData.id}/transfer-ownership`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          targetUserId: transferOwnershipTarget.user_id,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(errorData?.error || 'Failed to transfer ownership');
      }

      setClassData((currentClass) => (
        currentClass ? { ...currentClass, user_id: transferOwnershipTarget.user_id } : currentClass
      ));
      setClassRole('manager');
      setTransferOwnershipTarget(null);
      setTransferOwnershipEmail('');
      await loadMembers();
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Failed to transfer ownership');
      console.error('Error transferring ownership:', error);
      setMemberError(message);
    } finally {
      setUpdatingMemberId(null);
    }
  };

  const openTransferOwnershipDialog = (member: ClassMember) => {
    setMemberMenu(null);
    setTransferOwnershipTarget(member);
    setTransferOwnershipEmail('');
    setTransferOwnershipError(null);
  };

  const closeTransferOwnershipDialog = () => {
    if (updatingMemberId && transferOwnershipTarget?.user_id === updatingMemberId) return;
    setTransferOwnershipTarget(null);
    setTransferOwnershipEmail('');
    setTransferOwnershipError(null);
  };

  const persistNote = async (content: string, options?: { background?: boolean }) => {
    if (!classData || !auth.user) return true;

    const payload = {
      classId: classData.id,
      content,
    };

    if (options?.background) {
      const token = accessTokenRef.current;
      if (!token) return false;

      fetch('/api/notes/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch((error) => {
        console.error('Background note save error:', error);
      });

      return true;
    }

    setSavingNote(true);
    setNoteError(null);

    try {
      const { data, error } = await supabase
        .from('notes')
        .upsert(
          {
            class_id: classData.id,
            user_id: auth.user.id,
            content,
          },
          {
            onConflict: 'class_id,user_id',
          }
        )
        .select()
        .single();

      if (error || !data) throw error || new Error('Failed to save note');

      setCurrentNote(data as Note);
      return true;
    } catch (error) {
      console.error('Error saving note:', error);
      setNoteError(getErrorMessage(error, 'Failed to save note'));
      return false;
    } finally {
      setSavingNote(false);
    }
  };

  const savedNoteContent = currentNote?.content || '';
  const hasUnsavedNoteChanges = canUseNotes && activeTab === 'notes' && noteContent !== savedNoteContent;

  const handleTabChange = async (nextTab: TabType) => {
    if (nextTab === activeTab) return;

    if (activeTab === 'notes' && hasUnsavedNoteChanges) {
      const saved = await persistNote(noteContent);
      if (!saved) return;
    }

    setActiveTab(nextTab);
  };

  useEffect(() => {
    const handlePageHide = (event?: PageTransitionEvent | Event) => {
      if (event?.type === 'visibilitychange' && document.visibilityState !== 'hidden') {
        return;
      }

      const currentClassId = classIdRef.current;
      if (!currentClassId || !canUseNotesRef.current) return;

      const latestContent = noteContentRef.current;
      const savedContent = currentNoteContentRef.current;
      if (latestContent === savedContent) return;

      const token = accessTokenRef.current;
      if (!token) return;

      fetch('/api/notes/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          classId: currentClassId,
          content: latestContent,
        }),
        keepalive: true,
      }).catch((error) => {
        console.error('Background note save error:', error);
      });
    };

    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handlePageHide);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handlePageHide);
    };
  }, []);

  const handleSaveNote = async () => {
    await persistNote(noteContent);
  };

  if (auth.loading || loading) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <div className="text-center">
          <div className="inline-block h-8 w-8 animate-spin rounded-full border-b-2 border-sky-500"></div>
          <p className="mt-2 text-stone-600">Loading...</p>
        </div>
      </div>
    );
  }

  if (!auth.user || !classData) {
    return null;
  }

  const currentUserId = auth.user.id;
  const activeMemberMenuMember = memberMenu
    ? members.find((member) => member.user_id === memberMenu.memberId) ?? null
    : null;
  return (
    <div className="min-h-screen bg-[linear-gradient(180deg,_#f8fafc_0%,_#f3f4f6_48%,_#f8fafc_100%)]">
      <header className="relative z-30 border-b border-stone-200/80 bg-stone-50/90 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 py-5 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-4">
              <Link
                href="/dashboard"
                className="rounded-full border border-stone-300 bg-white p-2 text-stone-600 transition-colors hover:bg-stone-100 hover:text-slate-900"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
              </Link>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.24em] text-sky-700">Class Workspace</p>
                <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950">{classData.name}</h1>
                <p className="text-sm text-stone-600">{auth.user.user_metadata?.name || auth.user.email}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              {canEditClass && (
                <Link
                  href={`/dashboard/class/${slug}/concepts`}
                  className="rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 transition hover:bg-stone-100"
                >
                  Concept graph
                </Link>
              )}
              <Link
                href={`/dashboard/class/${slug}/tutor`}
                className="rounded-xl bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-sky-800"
              >
                Tutor
              </Link>
              <ProfileMenu />
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="space-y-6">
          <section className="rounded-[28px] border border-stone-200 bg-white/75 shadow-[0_20px_60px_rgba(15,23,42,0.06)] backdrop-blur">
          <div className="border-b border-stone-200/80 px-6 py-4">
            <nav className="flex flex-wrap gap-2" aria-label="Tabs">
              <button
                onClick={() => void handleTabChange('content')}
                className={`rounded-full px-4 py-2.5 font-medium text-sm transition-colors ${activeTab === 'content'
                  ? 'bg-slate-950 text-white'
                  : 'text-stone-600 hover:bg-stone-100 hover:text-slate-900'
                  }`}
              >
                <div className="flex items-center gap-2">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h3l2 2h7a2 2 0 012 2v9a2 2 0 01-2 2H6a2 2 0 01-2-2V6z" />
                  </svg>
                  Content
                </div>
              </button>
              <button
                onClick={() => void handleTabChange('notes')}
                className={`rounded-full px-4 py-2.5 font-medium text-sm transition-colors ${activeTab === 'notes'
                  ? 'bg-slate-950 text-white'
                  : 'text-stone-600 hover:bg-stone-100 hover:text-slate-900'
                  }`}
              >
                <div className="flex items-center gap-2">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                  Notes
                </div>
              </button>
              {canEditClass && (
                <button
                  onClick={() => void handleTabChange('students')}
                  className={`rounded-full px-4 py-2.5 font-medium text-sm transition-colors ${activeTab === 'students'
                    ? 'bg-slate-950 text-white'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-slate-900'
                    }`}
                >
                  <div className="flex items-center gap-2">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5V4H2v16h5m10 0v-2a3 3 0 00-3-3H10a3 3 0 00-3 3v2m10 0H7m10-9a3 3 0 11-6 0 3 3 0 016 0zm-8 3a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    Manage Access
                  </div>
                </button>
              )}
            </nav>
          </div>

          <div className="p-6">
            {/* Kept mounted so the loaded content and the filter survive switching tabs. */}
            {classRole && (
              <div className={activeTab === 'content' ? '' : 'hidden'}>
                <ContentTab classId={classData.id} slug={slug} canEditClass={canEditClass} />
              </div>
            )}

            {activeTab === 'notes' && (
              <div>
                <div className="flex justify-between items-center mb-6">
                  <div>
                    <h3 className="text-lg font-semibold text-slate-950">My Notes</h3>
                    <p className="text-sm text-stone-500">Markdown supported.</p>
                  </div>
                  {canUseNotes && (
                    <button
                      onClick={() => void handleSaveNote()}
                      disabled={savingNote}
                      className="rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {savingNote ? 'Saving...' : 'Save'}
                    </button>
                  )}
                </div>
                {noteError && (
                  <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {noteError}
                  </div>
                )}
                <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white/90">
                  <textarea
                    value={noteContent}
                    onChange={(e) => canUseNotes && setNoteContent(e.target.value)}
                    readOnly={!canUseNotes}
                    placeholder={canUseNotes ? 'Write your markdown notes here...' : 'Notes are unavailable for your access level'}
                    className="h-96 w-full resize-none bg-transparent px-5 py-4 text-[15px] leading-7 text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 read-only:bg-stone-50/70"
                  />
                </div>
                {currentNote && currentNote.updated_at && (
                  <p className="mt-2 text-xs text-stone-500">
                    Last updated: {new Date(currentNote.updated_at).toLocaleString()}
                  </p>
                )}
              </div>
            )}

            {activeTab === 'students' && canEditClass && (
              <div className="space-y-6">
                <div className="flex flex-col gap-4 rounded-2xl border border-stone-200 bg-stone-50/80 p-4 md:flex-row md:items-end">
                  <div className="flex-1">
                    <label htmlFor="member-email" className="mb-1 block text-sm font-medium text-stone-700">
                      Add Student By Email
                    </label>
                    <input
                      id="member-email"
                      type="email"
                      value={memberEmail}
                      onChange={(e) => setMemberEmail(e.target.value)}
                      placeholder="student@example.com"
                      className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </div>
                  <button
                    onClick={handleAddMember}
                    disabled={addingMember || !memberEmail.trim()}
                    className="rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {addingMember ? 'Adding...' : 'Add Student'}
                  </button>
                </div>
                <p className="text-sm text-stone-500">
                  Managers can add or remove students. Owners can also promote managers, demote them, and transfer ownership.
                </p>

                {memberError && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {memberError}
                  </div>
                )}

                {membersLoading ? (
                  <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50/80 py-12 text-center">
                    <p className="text-stone-500">Loading members...</p>
                  </div>
                ) : members.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50/80 py-12 text-center">
                    <p className="text-stone-500">No members have been added to this class yet.</p>
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-2xl border border-stone-200 bg-stone-50/60">
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-stone-200">
                        <thead className="bg-stone-100/80">
                          <tr>
                            <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-stone-500">Name</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-stone-500">Email</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-stone-500">Role</th>
                            <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-stone-500">Added</th>
                            <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-stone-500">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-200 bg-white/90">
                          {members.map((member) => {
                            const isCurrentUser = member.user_id === currentUserId;
                            const canRemoveMember = member.role === 'student' || (isOwner && member.role === 'manager');
                            const canPromoteMember = isOwner && member.role === 'student';
                            const canDemoteMember = isOwner && member.role === 'manager';
                            const canTransferToMember = isOwner && member.role !== 'owner';
                            const isBusy = updatingMemberId === member.user_id;
                            const hasActions = canPromoteMember || canDemoteMember || canTransferToMember || canRemoveMember;

                            return (
                              <tr key={member.user_id} className="hover:bg-stone-50/80">
                                <td className="px-4 py-4 text-sm font-medium text-slate-950">
                                  {member.name}
                                  {isCurrentUser && <span className="ml-2 text-xs text-stone-500">(You)</span>}
                                </td>
                                <td className="px-4 py-4 text-sm text-stone-600">{member.email}</td>
                                <td className="px-4 py-4 text-sm text-stone-600">
                                  <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${memberRoleStyles[member.role].className}`}>
                                    {memberRoleStyles[member.role].label}
                                  </span>
                                </td>
                                <td className="px-4 py-4 text-sm text-stone-600">{formatDate(member.created_at)}</td>
                                <td className="px-4 py-4 text-right">
                                  {hasActions ? (
                                    <div className="inline-flex justify-end">
                                      <button
                                        onClick={(event) => {
                                          const rect = event.currentTarget.getBoundingClientRect();
                                          const menuWidth = 192;
                                          const menuLeft = Math.min(window.innerWidth - menuWidth - 16, Math.max(16, rect.right - menuWidth));
                                          const menuTop = Math.min(window.innerHeight - 16, rect.bottom + 8);

                                          setMemberMenu((current) => (
                                            current?.memberId === member.user_id
                                              ? null
                                              : { memberId: member.user_id, top: menuTop, left: menuLeft }
                                          ));
                                        }}
                                        data-member-menu-trigger={member.user_id}
                                        disabled={isBusy}
                                        className="rounded-xl border border-stone-300 bg-white p-2 text-stone-500 transition hover:border-stone-400 hover:bg-stone-50 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                                        aria-label={`Open actions for ${member.email}`}
                                      >
                                        <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
                                          <path d="M10 6a1.5 1.5 0 110-3 1.5 1.5 0 010 3zm0 5.5a1.5 1.5 0 110-3 1.5 1.5 0 010 3zm0 5.5a1.5 1.5 0 110-3 1.5 1.5 0 010 3z" />
                                        </svg>
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-stone-400">No actions</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
        </div>
      </div>

      {memberMenu && activeMemberMenuMember && (
        <div
          ref={memberMenuRef}
          className="fixed z-50 min-w-52 overflow-hidden rounded-2xl border border-stone-200 bg-white/95 py-1 shadow-[0_22px_60px_rgba(15,23,42,0.16)] backdrop-blur"
          style={{ top: memberMenu.top, left: memberMenu.left }}
        >
          {isOwner && activeMemberMenuMember.role === 'student' && (
            <button
              onClick={() => void handleChangeMemberRole(activeMemberMenuMember, 'manager')}
              className="block w-full px-4 py-2.5 text-left text-sm font-medium text-stone-700 hover:bg-stone-50"
            >
              Make Manager
            </button>
          )}
          {isOwner && activeMemberMenuMember.role === 'manager' && (
            <button
              onClick={() => void handleChangeMemberRole(activeMemberMenuMember, 'student')}
              className="block w-full px-4 py-2.5 text-left text-sm font-medium text-stone-700 hover:bg-stone-50"
            >
              Make Student
            </button>
          )}
          {isOwner && activeMemberMenuMember.role !== 'owner' && (
            <button
              onClick={() => openTransferOwnershipDialog(activeMemberMenuMember)}
              className="block w-full px-4 py-2.5 text-left text-sm font-medium text-amber-700 hover:bg-amber-50"
            >
              Transfer Ownership
            </button>
          )}
          {(activeMemberMenuMember.role === 'student' || (isOwner && activeMemberMenuMember.role === 'manager')) && (
            <button
              onClick={() => void handleRemoveMember(activeMemberMenuMember)}
              className="block w-full px-4 py-2.5 text-left text-sm font-medium text-red-600 hover:bg-red-50"
            >
              Remove
            </button>
          )}
        </div>
      )}

      {transferOwnershipTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 px-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[28px] border border-stone-200 bg-white/95 p-6 shadow-[0_28px_80px_rgba(15,23,42,0.18)]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-amber-700">Sensitive Action</p>
                <h4 className="mt-2 text-lg font-semibold text-slate-950">Transfer Ownership</h4>
                <p className="mt-2 text-sm leading-7 text-stone-600">
                  Type <span className="font-medium text-slate-950">{transferOwnershipTarget.email}</span> to confirm transferring ownership.
                  You will become a manager after this change.
                </p>
              </div>
              <button
                onClick={closeTransferOwnershipDialog}
                disabled={updatingMemberId === transferOwnershipTarget.user_id}
                className="rounded-xl p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-600 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Close transfer ownership dialog"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="mt-5">
              <label htmlFor="transfer-ownership-email" className="block text-sm font-medium text-stone-700">
                Confirm with email
              </label>
              <input
                id="transfer-ownership-email"
                type="email"
                value={transferOwnershipEmail}
                onChange={(event) => {
                  setTransferOwnershipEmail(event.target.value);
                  if (transferOwnershipError) {
                    setTransferOwnershipError(null);
                  }
                }}
                placeholder={transferOwnershipTarget.email}
                className="mt-2 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              {transferOwnershipError && (
                <p className="mt-2 text-sm text-red-600">{transferOwnershipError}</p>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={closeTransferOwnershipDialog}
                disabled={updatingMemberId === transferOwnershipTarget.user_id}
                className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleTransferOwnership()}
                disabled={updatingMemberId === transferOwnershipTarget.user_id}
                className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {updatingMemberId === transferOwnershipTarget.user_id ? 'Transferring...' : 'Transfer Ownership'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
