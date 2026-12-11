-- =========================================================================
-- DAKH EDU SOLUTIONS — SAFE AUTH ACCOUNT CLEANUP MIGRATION (2026)
-- =========================================================================
-- PURPOSE:
--   1. Prevent CASCADE deletion of public.students, public.lms_submissions,
--      and public.lms_student_progress when a completed intern's auth.users
--      account is safely removed.
--   2. Create an admin-only public.auth_cleanup_logs table to track dry-runs,
--      deletions, skipped/protected accounts, and retryable failures.
--
-- SAFETY:
--   - 100% NON-DESTRUCTIVE. Deletes ZERO rows from any table.
--   - Preserves all student details, internship registrations, payments,
--     project submissions, LMS progress, and certificates.
--   - Review and run in Supabase SQL Editor BEFORE enabling production cleanup.
-- =========================================================================

-- =========================================================================
-- STEP 0 (OPTIONAL READ-ONLY AUDIT): Inspect live FKs, Triggers & Storage
-- Run these SELECT queries first to verify live database dependencies.
-- =========================================================================
-- 0A. Foreign keys referencing auth.users across all schemas:a
-- SELECT
--   tc.table_schema,
--   tc.table_name,
--   kcu.column_name,
--   tc.constraint_name,
--   rc.delete_rule
-- FROM information_schema.table_constraints tc
-- JOIN information_schema.key_column_usage kcu
--   ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
-- JOIN information_schema.referential_constraints rc
--   ON tc.constraint_name = rc.constraint_name AND tc.table_schema = rc.constraint_schema
-- JOIN information_schema.constraint_column_usage ccu
--   ON rc.unique_constraint_name = ccu.constraint_name AND rc.unique_constraint_schema = ccu.constraint_schema
-- WHERE ccu.table_schema = 'auth' AND ccu.table_name = 'users';

-- 0B. Triggers on auth.users or public.students:
-- SELECT event_object_schema, event_object_table, trigger_name, event_manipulation, action_statement
-- FROM information_schema.triggers
-- WHERE (event_object_schema = 'auth' AND event_object_table = 'users')
--    OR (event_object_schema = 'public' AND event_object_table = 'students');

-- 0C. Storage objects owned by auth users (if any):
-- SELECT bucket_id, COUNT(*) AS object_count
-- FROM storage.objects
-- WHERE owner IS NOT NULL
-- GROUP BY bucket_id;


-- =========================================================================
-- STEP 1: Replace ON DELETE CASCADE with ON DELETE SET NULL on public.students
-- =========================================================================
-- Previously:
--   public.students.auth_id REFERENCES auth.users(id) ON DELETE CASCADE
--   public.lms_submissions.student_id REFERENCES public.students(id) ON DELETE CASCADE
--   public.lms_student_progress.student_id REFERENCES public.students(id) ON DELETE CASCADE
--
-- Changing students.auth_id to ON DELETE SET NULL breaks the cascade chain
-- so deleting an auth.users record NEVER deletes students, lms_submissions,
-- or lms_student_progress.

-- Drop by standard name first (idempotent)
ALTER TABLE public.students DROP CONSTRAINT IF EXISTS students_auth_id_fkey;

-- Also drop any differently-named FK on public.students(auth_id) via pg_constraint
DO $$
DECLARE
  v_constraint_name text;
BEGIN
  FOR v_constraint_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE c.contype = 'f'
      AND n.nspname = 'public'
      AND t.relname = 'students'
      AND a.attname = 'auth_id'
  LOOP
    EXECUTE format('ALTER TABLE public.students DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;
END $$;

ALTER TABLE public.students
  ADD CONSTRAINT students_auth_id_fkey
  FOREIGN KEY (auth_id)
  REFERENCES auth.users(id)
  ON DELETE SET NULL;


-- =========================================================================
-- STEP 2: Create Auth Cleanup Audit & Retry Log Table
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.auth_cleanup_logs (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  auth_user_id uuid,
  email text NOT NULL,
  student_id uuid REFERENCES public.students(id) ON DELETE SET NULL,
  registration_id uuid REFERENCES public.registrations(id) ON DELETE SET NULL,
  certificate_id text,
  status text NOT NULL DEFAULT 'pending', -- 'deleted', 'failed', 'skipped', 'dry_run'
  reason text,
  error_message text,
  attempts integer NOT NULL DEFAULT 1,
  triggered_by text,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_cleanup_logs_status
  ON public.auth_cleanup_logs (status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_cleanup_logs_email
  ON public.auth_cleanup_logs (lower(email));

ALTER TABLE public.auth_cleanup_logs ENABLE ROW LEVEL SECURITY;

-- Strict Admin-only RLS (service_role bypasses RLS for backend API)
DROP POLICY IF EXISTS "Admins manage auth_cleanup_logs" ON public.auth_cleanup_logs;
CREATE POLICY "Admins manage auth_cleanup_logs" ON public.auth_cleanup_logs
  FOR ALL
  USING (
    auth.jwt() ->> 'email' IN (
      'ceo@dakhedusolutions.in',
      'dakhedusolution@gmail.com',
      'admin@dakhedusolutions.in'
    )
  )
  WITH CHECK (
    auth.jwt() ->> 'email' IN (
      'ceo@dakhedusolutions.in',
      'dakhedusolution@gmail.com',
      'admin@dakhedusolutions.in'
    )
  );


-- =========================================================================
-- ROLLBACK INSTRUCTIONS (If ever needed — do not run unless rolling back)
-- =========================================================================
-- ALTER TABLE public.students DROP CONSTRAINT IF EXISTS students_auth_id_fkey;
-- ALTER TABLE public.students ADD CONSTRAINT students_auth_id_fkey
--   FOREIGN KEY (auth_id) REFERENCES auth.users(id) ON DELETE CASCADE;
-- DROP TABLE IF EXISTS public.auth_cleanup_logs;
