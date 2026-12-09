-- ============================================================================
-- DAKH EDU SOLUTIONS — 2026 SECURITY HARDENING MIGRATION (NON-DESTRUCTIVE)
-- ============================================================================
-- IMPORTANT:
--   1. Review this script before executing in Supabase SQL Editor.
--   2. Zero rows are deleted; existing student & registration data is preserved.
--   3. Takes effect immediately on RLS policies and Storage object permissions.
--   4. Rollback block is provided at the bottom of this file.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- PRE-FLIGHT BACKUP (Optional — run before applying if you want a snapshot)
-- ----------------------------------------------------------------------------
-- CREATE TABLE IF NOT EXISTS public.backup_students_20261209 AS TABLE public.students;
-- CREATE TABLE IF NOT EXISTS public.backup_registrations_20261209 AS TABLE public.registrations;

-- ----------------------------------------------------------------------------
-- 1. Strict Helper: Admin / Team Role Verification
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin_or_team()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN (
    EXISTS (
      SELECT 1 FROM public.team_members
      WHERE lower(email) = lower(coalesce(auth.jwt()->>'email', ''))
    )
    OR lower(coalesce(auth.jwt()->>'email', '')) IN (
      'ceo@dakhedusolutions.in',
      'admin@dakhedusolutions.in',
      'dakhedusolution@gmail.com'
    )
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Enable RLS Across All Public Tables
-- ----------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.email_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.cold_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.team_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.lms_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.lms_module_contents ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.lms_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.lms_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.lms_student_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.lms_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.freelancer_applications ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 3. Drop Any Legacy Permissive Policies (`USING (true)` on sensitive tables)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public read students" ON public.students;
DROP POLICY IF EXISTS "Public insert students" ON public.students;
DROP POLICY IF EXISTS "Public update students" ON public.students;
DROP POLICY IF EXISTS "Public delete students" ON public.students;
DROP POLICY IF EXISTS "Students can read own data" ON public.students;
DROP POLICY IF EXISTS "Students can update own data" ON public.students;
DROP POLICY IF EXISTS "Admins/Team can full access students" ON public.students;

DROP POLICY IF EXISTS "Allow public insert access to registrations" ON public.registrations;
DROP POLICY IF EXISTS "Allow authenticated read/write access to registrations" ON public.registrations;
DROP POLICY IF EXISTS "Public can insert registrations" ON public.registrations;
DROP POLICY IF EXISTS "Admins/Team can full access registrations" ON public.registrations;

DROP POLICY IF EXISTS "Students read own submissions" ON public.lms_submissions;
DROP POLICY IF EXISTS "Students insert submissions" ON public.lms_submissions;
DROP POLICY IF EXISTS "Students can read own lms_submissions" ON public.lms_submissions;
DROP POLICY IF EXISTS "Students can insert own lms_submissions" ON public.lms_submissions;
DROP POLICY IF EXISTS "Admins/Team can full access lms_submissions" ON public.lms_submissions;

DROP POLICY IF EXISTS "Students can read own lms_student_progress" ON public.lms_student_progress;
DROP POLICY IF EXISTS "Students can insert/update own lms_student_progress" ON public.lms_student_progress;
DROP POLICY IF EXISTS "Admins/Team can full access lms_student_progress" ON public.lms_student_progress;

DROP POLICY IF EXISTS "Public read announcements" ON public.lms_announcements;
DROP POLICY IF EXISTS "Students can read lms_announcements" ON public.lms_announcements;
DROP POLICY IF EXISTS "Admins/Team can full access lms_announcements" ON public.lms_announcements;

-- ----------------------------------------------------------------------------
-- 4. Recreate Strict Least-Privilege Policies
-- ----------------------------------------------------------------------------

-- STUDENTS: Only the authenticated student (`auth_id = auth.uid()`) or Admin/Team
CREATE POLICY "Students read own row" ON public.students
  FOR SELECT USING (auth.uid() = auth_id);
CREATE POLICY "Students update own safe fields" ON public.students
  FOR UPDATE USING (auth.uid() = auth_id)
  WITH CHECK (auth.uid() = auth_id);
CREATE POLICY "Admins/Team full access students" ON public.students
  FOR ALL USING (public.is_admin_or_team());

-- REGISTRATIONS: No anonymous/public SELECT/UPDATE/DELETE; inserts go through
-- server-side /api/registration-ack (service_role) or strictly Pending inserts.
CREATE POLICY "Admins/Team full access registrations" ON public.registrations
  FOR ALL USING (public.is_admin_or_team());
CREATE POLICY "Authenticated student insert own student link" ON public.students
  FOR INSERT WITH CHECK (auth.uid() = auth_id);

-- EMAIL OUTBOX: Strictly service_role / Admin only (zero public access)
CREATE POLICY "Admins/Team read email_outbox" ON public.email_outbox
  FOR SELECT USING (public.is_admin_or_team());

-- LMS SUBMISSIONS & PROGRESS: Strict owner check via students.auth_id
CREATE POLICY "Students read own lms_submissions" ON public.lms_submissions
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.students WHERE id = lms_submissions.student_id AND auth_id = auth.uid())
  );
CREATE POLICY "Students insert own lms_submissions" ON public.lms_submissions
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM public.students WHERE id = student_id AND auth_id = auth.uid())
  );
CREATE POLICY "Admins/Team full access lms_submissions" ON public.lms_submissions
  FOR ALL USING (public.is_admin_or_team());

CREATE POLICY "Students manage own lms_student_progress" ON public.lms_student_progress
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.students WHERE id = lms_student_progress.student_id AND auth_id = auth.uid())
  );
CREATE POLICY "Admins/Team full access lms_student_progress" ON public.lms_student_progress
  FOR ALL USING (public.is_admin_or_team());

-- LMS ANNOUNCEMENTS: Public/authenticated read for pricing config & student announcements;
-- write strictly restricted to Admin/Team.
CREATE POLICY "Public read lms_announcements" ON public.lms_announcements
  FOR SELECT USING (true);
CREATE POLICY "Admins/Team full access lms_announcements" ON public.lms_announcements
  FOR ALL USING (public.is_admin_or_team());

-- ----------------------------------------------------------------------------
-- 5. Storage Bucket Permissions Lockdown
-- ----------------------------------------------------------------------------
-- Prevents anonymous public uploads, overwrites, or deletions in any Supabase Storage bucket.
DROP POLICY IF EXISTS "Public upload access" ON storage.objects;
DROP POLICY IF EXISTS "Public delete access" ON storage.objects;
DROP POLICY IF EXISTS "Admins/Team manage storage objects" ON storage.objects;

CREATE POLICY "Admins/Team manage storage objects" ON storage.objects
  FOR ALL USING (public.is_admin_or_team())
  WITH CHECK (public.is_admin_or_team());

-- ============================================================================
-- ROLLBACK INSTRUCTIONS (If you ever need to revert strict policies)
-- ============================================================================
-- DROP POLICY IF EXISTS "Students read own row" ON public.students;
-- DROP POLICY IF EXISTS "Students update own safe fields" ON public.students;
-- DROP POLICY IF EXISTS "Admins/Team full access students" ON public.students;
-- DROP POLICY IF EXISTS "Authenticated student insert own student link" ON public.students;
-- DROP POLICY IF EXISTS "Admins/Team full access registrations" ON public.registrations;
-- DROP POLICY IF EXISTS "Admins/Team read email_outbox" ON public.email_outbox;
-- DROP POLICY IF EXISTS "Admins/Team manage storage objects" ON storage.objects;
-- (Then re-apply supabase-secure-rls.sql if needed.)
