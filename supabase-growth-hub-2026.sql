-- =========================================================================
-- DAKH WORKSPACE — GROWTH HUB, ASSOCIATES, LEDGER & CAMPAIGNS MIGRATION (2026)
-- =========================================================================
-- SAFETY:
--   - 100% NON-DESTRUCTIVE. Deletes ZERO rows from any existing table.
--   - Extends public.growth_partners cleanly and adds immutable ledger,
--     referral attribution, withdrawals, campaigns, claims, and audit logs.
--   - Enforces strict Row Level Security (RLS) so partners & associates can
--     never access each other's private financial data or self-credit balances.
--   - Run in Supabase SQL Editor after reviewing.
-- =========================================================================

-- 1. Ensure base public.growth_partners exists & extend with Growth Hub columns
CREATE TABLE IF NOT EXISTS public.growth_partners (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  auth_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name text NOT NULL,
  college text NOT NULL DEFAULT '—',
  phone text NOT NULL DEFAULT '—',
  email text NOT NULL UNIQUE,
  role text NOT NULL DEFAULT 'growth_partner', -- 'growth_partner' | 'growth_associate'
  status text NOT NULL DEFAULT 'Pending',      -- 'Pending' | 'Approved' | 'Suspended' | 'Removed'
  referral_code text UNIQUE,
  approved_at timestamp with time zone,
  approved_by text,
  suspended_at timestamp with time zone,
  suspended_by text,
  removed_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.growth_partners
  ADD COLUMN IF NOT EXISTS partner_code text UNIQUE,
  ADD COLUMN IF NOT EXISTS team_invite_code text UNIQUE,
  ADD COLUMN IF NOT EXISTS parent_partner_id uuid REFERENCES public.growth_partners(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS upi_id text;

CREATE INDEX IF NOT EXISTS idx_growth_partners_parent ON public.growth_partners (parent_partner_id);
CREATE INDEX IF NOT EXISTS idx_growth_partners_partner_code ON public.growth_partners (partner_code);
CREATE INDEX IF NOT EXISTS idx_growth_partners_invite_code ON public.growth_partners (team_invite_code);

-- Single-level hierarchy guard: Growth Partners cannot have a parent; Associates cannot have a team_invite_code
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_single_level_hierarchy'
  ) THEN
    ALTER TABLE public.growth_partners
      ADD CONSTRAINT chk_single_level_hierarchy CHECK (
        (role = 'growth_partner' AND parent_partner_id IS NULL)
        OR
        (role = 'growth_associate' AND team_invite_code IS NULL)
      );
  END IF;
END $$;

-- 2. Admin-Configurable Referral Campaigns
CREATE TABLE IF NOT EXISTS public.growth_campaigns (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text,
  program_fee numeric(10,2) NOT NULL DEFAULT 399 CHECK (program_fee >= 0),
  direct_commission numeric(10,2) NOT NULL DEFAULT 100 CHECK (direct_commission >= 0 AND direct_commission <= 100),
  associate_commission numeric(10,2) NOT NULL DEFAULT 70 CHECK (associate_commission >= 0 AND associate_commission <= 100),
  team_commission numeric(10,2) NOT NULL DEFAULT 30 CHECK (team_commission >= 0 AND team_commission <= 100),
  status text NOT NULL DEFAULT 'Active', -- 'Active' | 'Paused' | 'Archived'
  created_by text,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  CONSTRAINT chk_total_commission_cap CHECK (
    direct_commission <= 100 AND (associate_commission + team_commission) <= 100
  )
);

-- Seed default active campaign (idempotent)
INSERT INTO public.growth_campaigns (
  name, slug, description, program_fee, direct_commission, associate_commission, team_commission, status, created_by
)
VALUES (
  'DAKH Internship Program 2026',
  'dakh-internship-2026',
  'Flagship ₹399 hands-on online internship with verified completion certificate & live mentor guidance.',
  399,
  100,
  70,
  30,
  'Active',
  'system'
)
ON CONFLICT (slug) DO NOTHING;

-- 3. Referral Attributions (Captured BEFORE payment, preserved after payment & rate changes)
CREATE TABLE IF NOT EXISTS public.growth_referral_attributions (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  registration_id uuid NOT NULL UNIQUE REFERENCES public.registrations(id) ON DELETE CASCADE,
  referral_code text NOT NULL,
  referral_type text NOT NULL CHECK (referral_type IN ('direct', 'team')),
  partner_id uuid REFERENCES public.growth_partners(id) ON DELETE SET NULL,
  associate_id uuid REFERENCES public.growth_partners(id) ON DELETE SET NULL,
  campaign_id uuid REFERENCES public.growth_campaigns(id) ON DELETE SET NULL,
  -- Snapshot of rates at registration time (protects earned commission if campaign changes later)
  program_fee numeric(10,2) NOT NULL DEFAULT 399,
  direct_commission numeric(10,2) NOT NULL DEFAULT 100,
  associate_commission numeric(10,2) NOT NULL DEFAULT 70,
  team_commission numeric(10,2) NOT NULL DEFAULT 30,
  status text NOT NULL DEFAULT 'Pending', -- 'Pending' | 'Credited' | 'Reversed' | 'Rejected'
  credited_at timestamp with time zone,
  reversed_at timestamp with time zone,
  reversal_reason text,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_growth_attr_partner ON public.growth_referral_attributions (partner_id, status);
CREATE INDEX IF NOT EXISTS idx_growth_attr_associate ON public.growth_referral_attributions (associate_id, status);

-- 4. Immutable Wallet Ledger (Single source of truth for all balances & payouts)
CREATE TABLE IF NOT EXISTS public.growth_wallet_ledger (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  partner_id uuid NOT NULL REFERENCES public.growth_partners(id) ON DELETE RESTRICT,
  entry_type text NOT NULL CHECK (entry_type IN (
    'DIRECT_COMMISSION',
    'TEAM_COMMISSION',
    'ASSOCIATE_COMMISSION',
    'COMMISSION_REVERSAL',
    'WITHDRAWAL_RESERVE',
    'WITHDRAWAL_RELEASE',
    'WITHDRAWAL_PAID'
  )),
  amount numeric(10,2) NOT NULL,
  registration_id uuid REFERENCES public.registrations(id) ON DELETE SET NULL,
  withdrawal_id uuid,
  idempotency_key text NOT NULL UNIQUE,
  note text,
  created_by text,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_growth_ledger_partner ON public.growth_wallet_ledger (partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_growth_ledger_reg ON public.growth_wallet_ledger (registration_id);

-- 5. Manual UPI Withdrawal Requests (Min ₹100, Weekly, Reserved on Request)
CREATE TABLE IF NOT EXISTS public.growth_withdrawals (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  partner_id uuid NOT NULL REFERENCES public.growth_partners(id) ON DELETE RESTRICT,
  amount numeric(10,2) NOT NULL CHECK (amount >= 100),
  upi_id text NOT NULL,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Paid', 'Rejected')),
  upi_reference text,
  admin_note text,
  processed_by text,
  processed_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_growth_withdrawals_partner ON public.growth_withdrawals (partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_growth_withdrawals_status ON public.growth_withdrawals (status, created_at DESC);

-- 6. Missing Referral Claims (Submitted within 24 hours, Admin-Verified)
CREATE TABLE IF NOT EXISTS public.growth_referral_claims (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  partner_id uuid NOT NULL REFERENCES public.growth_partners(id) ON DELETE CASCADE,
  student_email text NOT NULL,
  student_phone text,
  registration_id uuid REFERENCES public.registrations(id) ON DELETE SET NULL,
  proof_note text,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
  admin_note text,
  reviewed_by text,
  reviewed_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_growth_claims_status ON public.growth_referral_claims (status, created_at DESC);

-- 7. Financial & Administrative Audit Logs
CREATE TABLE IF NOT EXISTS public.growth_audit_logs (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  actor_email text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  details jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_growth_audit_created ON public.growth_audit_logs (created_at DESC);

-- =========================================================================
-- STRICT ROW LEVEL SECURITY (RLS) POLICIES
-- =========================================================================
ALTER TABLE public.growth_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_referral_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_wallet_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_referral_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_audit_logs ENABLE ROW LEVEL SECURITY;

-- Helper inline check for Admin emails (service_role bypasses RLS for trusted backend APIs)
DROP POLICY IF EXISTS "Growth partners read own profile" ON public.growth_partners;
DROP POLICY IF EXISTS "Admins manage growth_partners" ON public.growth_partners;
CREATE POLICY "Growth partners read own profile" ON public.growth_partners
  FOR SELECT USING (auth.uid() IS NOT NULL AND auth.uid() = auth_id);
CREATE POLICY "Admins manage growth_partners" ON public.growth_partners
  FOR ALL USING (auth.jwt() ->> 'email' IN ('ceo@dakhedusolutions.in', 'dakhedusolution@gmail.com', 'admin@dakhedusolutions.in'));

DROP POLICY IF EXISTS "Authenticated read active campaigns" ON public.growth_campaigns;
DROP POLICY IF EXISTS "Admins manage campaigns" ON public.growth_campaigns;
CREATE POLICY "Authenticated read active campaigns" ON public.growth_campaigns
  FOR SELECT USING (auth.uid() IS NOT NULL AND status = 'Active');
CREATE POLICY "Admins manage campaigns" ON public.growth_campaigns
  FOR ALL USING (auth.jwt() ->> 'email' IN ('ceo@dakhedusolutions.in', 'dakhedusolution@gmail.com', 'admin@dakhedusolutions.in'));

DROP POLICY IF EXISTS "Partners read own attributions" ON public.growth_referral_attributions;
DROP POLICY IF EXISTS "Admins manage attributions" ON public.growth_referral_attributions;
CREATE POLICY "Partners read own attributions" ON public.growth_referral_attributions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.growth_partners gp
      WHERE gp.auth_id = auth.uid()
        AND (gp.id = growth_referral_attributions.partner_id OR gp.id = growth_referral_attributions.associate_id)
    )
  );
CREATE POLICY "Admins manage attributions" ON public.growth_referral_attributions
  FOR ALL USING (auth.jwt() ->> 'email' IN ('ceo@dakhedusolutions.in', 'dakhedusolution@gmail.com', 'admin@dakhedusolutions.in'));

DROP POLICY IF EXISTS "Partners read own ledger" ON public.growth_wallet_ledger;
DROP POLICY IF EXISTS "Admins manage ledger" ON public.growth_wallet_ledger;
CREATE POLICY "Partners read own ledger" ON public.growth_wallet_ledger
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.growth_partners gp
      WHERE gp.auth_id = auth.uid() AND gp.id = growth_wallet_ledger.partner_id
    )
  );
CREATE POLICY "Admins manage ledger" ON public.growth_wallet_ledger
  FOR ALL USING (auth.jwt() ->> 'email' IN ('ceo@dakhedusolutions.in', 'dakhedusolution@gmail.com', 'admin@dakhedusolutions.in'));

DROP POLICY IF EXISTS "Partners read own withdrawals" ON public.growth_withdrawals;
DROP POLICY IF EXISTS "Admins manage withdrawals" ON public.growth_withdrawals;
CREATE POLICY "Partners read own withdrawals" ON public.growth_withdrawals
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.growth_partners gp
      WHERE gp.auth_id = auth.uid() AND gp.id = growth_withdrawals.partner_id
    )
  );
CREATE POLICY "Admins manage withdrawals" ON public.growth_withdrawals
  FOR ALL USING (auth.jwt() ->> 'email' IN ('ceo@dakhedusolutions.in', 'dakhedusolution@gmail.com', 'admin@dakhedusolutions.in'));

DROP POLICY IF EXISTS "Partners read own claims" ON public.growth_referral_claims;
DROP POLICY IF EXISTS "Admins manage claims" ON public.growth_referral_claims;
CREATE POLICY "Partners read own claims" ON public.growth_referral_claims
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.growth_partners gp
      WHERE gp.auth_id = auth.uid() AND gp.id = growth_referral_claims.partner_id
    )
  );
CREATE POLICY "Admins manage claims" ON public.growth_referral_claims
  FOR ALL USING (auth.jwt() ->> 'email' IN ('ceo@dakhedusolutions.in', 'dakhedusolution@gmail.com', 'admin@dakhedusolutions.in'));

DROP POLICY IF EXISTS "Admins read audit logs" ON public.growth_audit_logs;
CREATE POLICY "Admins read audit logs" ON public.growth_audit_logs
  FOR ALL USING (auth.jwt() ->> 'email' IN ('ceo@dakhedusolutions.in', 'dakhedusolution@gmail.com', 'admin@dakhedusolutions.in'));
