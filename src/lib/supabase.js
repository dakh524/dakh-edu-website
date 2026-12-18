import { createClient } from '@supabase/supabase-js';

// Public Supabase project URL and publishable anon key (safe for browser bundles; protected by RLS).
// Uses Vercel/Vite environment variables first, with public fallback so deployments never white-screen.
const DEFAULT_PUBLIC_SUPABASE_URL = "https://dutluhoqfxkfqlzbloxu.supabase.co";
const DEFAULT_PUBLIC_SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR1dGx1aG9xZnhrZnFsemJsb3h1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIyMDgyNTYsImV4cCI6MjA5Nzc4NDI1Nn0.Jy92QcG2keh7CklNa4_9bIZS4eRhT2DtSDSic7Yvn3g";

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || DEFAULT_PUBLIC_SUPABASE_URL).trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || DEFAULT_PUBLIC_SUPABASE_ANON_KEY).trim();

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
