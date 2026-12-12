import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const supabaseSecret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const isLocalDev = process.env.VERCEL_ENV !== 'production' && process.env.NODE_ENV !== 'production';
const effectiveKey = supabaseSecret || (isLocalDev ? process.env.VITE_SUPABASE_ANON_KEY : '');

if (!supabaseUrl) {
  console.warn('Warning: SUPABASE_URL environment variable is missing.');
}

if (!supabaseSecret) {
  console.warn('Warning: SUPABASE_SECRET_KEY environment variable is missing.' + (isLocalDev && effectiveKey ? ' Falling back to VITE_SUPABASE_ANON_KEY for local dev.' : ''));
}

export const hasServiceRoleKey = Boolean(supabaseSecret);

// Administrative server-side Supabase client (strictly server-side, never bundled into client Vite code)
// IMPORTANT: Never call `supabaseAdmin.auth.signInWithPassword()` on this singleton —
// GoTrue stores the signed-in user JWT in memory and overrides service_role on subsequent DB queries!
export const supabaseAdmin = createClient(supabaseUrl || 'https://placeholder.supabase.co', effectiveKey || 'missing-key', {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false
  }
});

/**
 * Returns a fresh, disposable Supabase client strictly for user password sign-in
 * so `supabaseAdmin` always remains pure service_role across warm serverless invocations.
 */
export function createSupabaseAuthClient() {
  const authKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || effectiveKey || 'missing-key';
  return createClient(supabaseUrl || 'https://placeholder.supabase.co', authKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false
    }
  });
}
