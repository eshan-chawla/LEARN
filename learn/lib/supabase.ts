import { createBrowserClient } from '@supabase/ssr';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables');
}

let browserClient: SupabaseClient | null = null;

function createPublicSupabaseClient(): SupabaseClient {
  if (typeof window === 'undefined') {
    return createClient(supabaseUrl, supabaseAnonKey);
  }

  browserClient ??= createBrowserClient(supabaseUrl, supabaseAnonKey);
  return browserClient;
}

// Browser sessions need cookie-backed auth so the Next.js proxy can read them.
export const supabase = createPublicSupabaseClient();

// Create a Supabase client with custom JWT token (for custom auth integration)
export function createSupabaseClient(accessToken?: string): SupabaseClient {
  if (!accessToken) {
    return createPublicSupabaseClient();
  }

  return createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

// Database types
export interface Database {
  public: {
    Tables: {
      users: {
        Row: {
          id: string;
          email: string;
          name: string;
          is_teacher: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email: string;
          name: string;
          is_teacher?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          name?: string;
          is_teacher?: boolean;
          created_at?: string;
          updated_at?: string;
        };
      };
      user_class: {
        Row: {
          user_id: string;
          class_id: string;
          role: 'owner' | 'manager' | 'student';
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          class_id: string;
          role?: 'owner' | 'manager' | 'student';
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          class_id?: string;
          role?: 'owner' | 'manager' | 'student';
          created_at?: string;
          updated_at?: string;
        };
      };
      classes: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          description: string | null;
          slug: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          description?: string | null;
          slug?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          description?: string | null;
          slug?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      book_sections: {
        Row: {
          id: string;
          class_id: string;
          title: string;
          position: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          class_id: string;
          title: string;
          position?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          class_id?: string;
          title?: string;
          position?: number;
          created_at?: string;
          updated_at?: string;
        };
      };
      recordings: {
        Row: {
          id: string;
          class_id: string;
          title: string;
          video_url: string;
          storage_path: string | null;
          duration: number | null;
          processing_status: 'pending' | 'processing' | 'completed' | 'failed';
          section_id: string | null;
          position: number;
          uploaded_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          class_id: string;
          title: string;
          video_url: string;
          storage_path?: string | null;
          duration?: number | null;
          processing_status?: 'pending' | 'processing' | 'completed' | 'failed';
          section_id?: string | null;
          position?: number;
          uploaded_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          class_id?: string;
          title?: string;
          video_url?: string;
          storage_path?: string | null;
          duration?: number | null;
          processing_status?: 'pending' | 'processing' | 'completed' | 'failed';
          section_id?: string | null;
          position?: number;
          uploaded_at?: string;
          updated_at?: string;
        };
      };
      books: {
        Row: {
          id: string;
          class_id: string;
          section_id: string | null;
          title: string;
          pdf_url: string;
          file_size: number | null;
          processing_status: 'pending' | 'processing' | 'completed' | 'failed';
          error_message: string | null;
          storage_path: string | null;
          position: number;
          uploaded_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          class_id: string;
          section_id?: string | null;
          title: string;
          pdf_url: string;
          file_size?: number | null;
          processing_status?: 'pending' | 'processing' | 'completed' | 'failed';
          error_message?: string | null;
          storage_path?: string | null;
          position?: number;
          uploaded_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          class_id?: string;
          section_id?: string | null;
          title?: string;
          pdf_url?: string;
          file_size?: number | null;
          processing_status?: 'pending' | 'processing' | 'completed' | 'failed';
          error_message?: string | null;
          storage_path?: string | null;
          position?: number;
          uploaded_at?: string;
          updated_at?: string;
        };
      };
      notes: {
        Row: {
          id: string;
          class_id: string;
          user_id: string;
          content: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          class_id: string;
          user_id: string;
          content?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          class_id?: string;
          user_id?: string;
          content?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
    };
  };
}
