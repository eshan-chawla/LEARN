'use client';

import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { User } from '@supabase/supabase-js';
import { getCurrentUser, onAuthStateChange, signIn as authSignIn, signOut as authSignOut, signUp as authSignUp } from '@/lib/auth';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  signUp: (email: string, password: string, name?: string) => Promise<{ success: boolean; error?: string }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Supabase re-emits SIGNED_IN / TOKEN_REFRESHED with a freshly built User object for
// the same account, e.g. every time the browser tab becomes visible again. Pages key
// their data-loading effects on `user`, so a new reference for an unchanged user makes
// them refetch and flash their loading state (which unmounted the video player).
function isSameUser(a: User | null, b: User | null) {
  if (a === b) return true;
  if (!a || !b || a.id !== b.id) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const applyUser = (nextUser: User | null) => {
      setUser((prevUser) => (isSameUser(prevUser, nextUser) ? prevUser : nextUser));
      setLoading(false);
    };

    // Check active session
    getCurrentUser().then(applyUser);

    // Listen for auth changes
    const subscription = onAuthStateChange(applyUser);

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    const { data, error } = await authSignIn(email, password);

    if (error) {
      return { success: false, error };
    }

    setUser(data?.user || null);
    return { success: true };
  };

  const signUp = async (email: string, password: string, name?: string) => {
    const { error } = await authSignUp(email, password, name);

    if (error) {
      return { success: false, error };
    }

    return { success: true };
  };

  const signOut = async () => {
    await authSignOut();
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        signIn,
        signUp,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
