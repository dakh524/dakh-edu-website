import { createClient } from '@supabase/supabase-js';

// Public publishable Supabase URL & anon key fallback (safe; identical to browser bundle)
const DEFAULT_PUBLIC_SUPABASE_URL = "https://dutluhoqfxkfqlzbloxu.supabase.co";
const DEFAULT_PUBLIC_SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR1dGx1aG9xZnhrZnFsemJsb3h1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIyMDgyNTYsImV4cCI6MjA5Nzc4NDI1Nn0.Jy92QcG2keh7CklNa4_9bIZS4eRhT2DtSDSic7Yvn3g";

const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || DEFAULT_PUBLIC_SUPABASE_URL).trim();
const supabaseSecret = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const isLocalDev = process.env.VERCEL_ENV !== 'production' && process.env.NODE_ENV !== 'production';
const effectiveKey = supabaseSecret || (isLocalDev ? (process.env.VITE_SUPABASE_ANON_KEY || DEFAULT_PUBLIC_SUPABASE_ANON_KEY) : '');

if (!supabaseSecret) {
  console.warn('Warning: SUPABASE_SECRET_KEY environment variable is missing.' + (isLocalDev && effectiveKey ? ' Falling back to public anon key for local dev.' : ''));
}

export const hasServiceRoleKey = Boolean(supabaseSecret);

// Administrative server-side Supabase client (strictly server-side, never bundled into client Vite code)
// IMPORTANT: Never call supabaseAdmin.auth.signInWithPassword() on this singleton —
// GoTrue stores the signed-in user JWT in memory and overrides service_role on subsequent DB queries!
export const supabaseAdmin = createClient(supabaseUrl, effectiveKey || 'missing-key', {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false
  }
});

/**
 * Returns a fresh, disposable Supabase client strictly for user password sign-in
 * using the publishable anon key (never sb_secret_*) so signInWithPassword always works
 * and supabaseAdmin remains pure service_role across warm serverless invocations.
 */
export function createSupabaseAuthClient() {
  const authKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    DEFAULT_PUBLIC_SUPABASE_ANON_KEY
  ).trim();
  return createClient(supabaseUrl, authKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false
    }
  });
}
