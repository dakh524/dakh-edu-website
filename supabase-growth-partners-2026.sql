-- =========================================================================
-- DAKH EDU SOLUTIONS — SECURE GROWTH PARTNER AUTH & RLS MIGRATION (2026)
-- =========================================================================
-- PURPOSE:
--   1. Create public.growth_partners table to preserve Growth Partner profiles,
--      referral history, and status independently of auth.users deletion.
--   2. Enforce strict Row Level Security (RLS):
--        - Partners can ONLY read their own row (auth.uid() = auth_id).
--        - Partners CANNOT read other partners' data.
--        - Partners CANNOT self-approve, change role, or modify status.
--        - Only authorized Admins (or service_role backend) can manage partners.
--   3. Use ON DELETE SET NULL on auth_id so removing an Auth account NEVER
--      deletes historical partner, referral, or earnings records.
--
-- SAFETY:
--   - 100% NON-DESTRUCTIVE. Deletes ZERO rows from any existing table.
--   - Does not modify students, registrations, payments, or certificates.
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.growth_partners (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  auth_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name text NOT NULL,
  college text NOT NULL,
  phone text NOT NULL,
  email text NOT NULL UNIQUE,
  role text NOT NULL DEFAULT 'growth_partner',
  status text NOT NULL DEFAULT 'Pending', -- 'Pending' | 'Approved' | 'Suspended' | 'Removed'
  referral_code text UNIQUE,
  approved_at timestamp with time zone,
  approved_by text,
  suspended_at timestamp with time zone,
  suspended_by text,
  removed_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_growth_partners_auth_id ON public.growth_partners (auth_id);
CREATE INDEX IF NOT EXISTS idx_growth_partners_email ON public.growth_partners (lower(email));
CREATE INDEX IF NOT EXISTS idx_growth_partners_status ON public.growth_partners (status);

ALTER TABLE public.growth_partners ENABLE ROW LEVEL SECURITY;

-- Drop existing policies safely for idempotent execution
DROP POLICY IF EXISTS "Growth partners read own profile" ON public.growth_partners;
DROP POLICY IF EXISTS "Admins manage growth_partners" ON public.growth_partners;

-- 1. Approved/authenticated partner can ONLY read their OWN record (never other partners)
CREATE POLICY "Growth partners read own profile" ON public.growth_partners
  FOR SELECT
  USING (auth.uid() IS NOT NULL AND auth.uid() = auth_id);

-- 2. Only authorized Admins can view, approve, suspend, or update growth_partners
CREATE POLICY "Admins manage growth_partners" ON public.growth_partners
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

-- Note: No public INSERT, UPDATE, or DELETE policy exists for anon or authenticated
-- non-admin users. All registration, approval, suspension, and removal operations
-- are enforced server-side via authorized Vercel API routes using service_role.
