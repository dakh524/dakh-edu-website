-- =========================================================================
-- DAKH GROWTH NETWORK — ROLE HIERARCHY, GROWTH MANAGERS & PROMOTIONS (2026)
-- =========================================================================
-- SAFETY:
--   - 100% NON-DESTRUCTIVE. Deletes ZERO rows from any existing table.
--   - Extends public.growth_partners with manager_id & growth_manager role.
--   - Adds public.growth_promotion_requests and public.growth_network_settings
--     (configurable promotion eligibility criteria + compliance payout toggle).
--   - Preserves ALL historical referral attribution, earnings, and payouts
--     when an Associate is promoted to Partner or Partner to Manager.
-- =========================================================================

-- 1. Ensure prerequisite columns exist on public.growth_partners (order-independent & idempotent)
ALTER TABLE public.growth_partners
  ADD COLUMN IF NOT EXISTS partner_code text UNIQUE,
  ADD COLUMN IF NOT EXISTS team_invite_code text UNIQUE,
  ADD COLUMN IF NOT EXISTS parent_partner_id uuid REFERENCES public.growth_partners(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS upi_id text,
  ADD COLUMN IF NOT EXISTS manager_id uuid REFERENCES public.growth_partners(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS promoted_at timestamp with time zone;

CREATE INDEX IF NOT EXISTS idx_growth_partners_parent ON public.growth_partners (parent_partner_id);
CREATE INDEX IF NOT EXISTS idx_growth_partners_manager ON public.growth_partners (manager_id);

-- Update single-level hierarchy CHECK constraint to allow growth_manager cleanly:
--   - growth_associate: may have parent_partner_id, CANNOT have team_invite_code or manager_id
--   - growth_partner: CANNOT have parent_partner_id (independent!), may have team_invite_code and manager_id
--   - growth_manager: CANNOT have parent_partner_id or manager_id
ALTER TABLE public.growth_partners DROP CONSTRAINT IF EXISTS chk_single_level_hierarchy;
ALTER TABLE public.growth_partners
  ADD CONSTRAINT chk_single_level_hierarchy CHECK (
    (role = 'growth_partner' AND parent_partner_id IS NULL)
    OR
    (role = 'growth_associate' AND team_invite_code IS NULL)
    OR
    (role = 'growth_manager' AND parent_partner_id IS NULL AND manager_id IS NULL)
  );

-- 2. Promotion Requests Table (Growth Associate -> Growth Partner -> Growth Manager)
CREATE TABLE IF NOT EXISTS public.growth_promotion_requests (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  partner_id uuid NOT NULL REFERENCES public.growth_partners(id) ON DELETE CASCADE,
  from_role text NOT NULL CHECK (from_role IN ('growth_associate', 'growth_partner')),
  requested_role text NOT NULL CHECK (requested_role IN ('growth_partner', 'growth_manager')),
  verified_referrals_snapshot integer NOT NULL DEFAULT 0,
  active_associates_snapshot integer NOT NULL DEFAULT 0,
  statement text,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
  admin_note text,
  reviewed_by text,
  reviewed_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_growth_promotions_status
  ON public.growth_promotion_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_growth_promotions_partner
  ON public.growth_promotion_requests (partner_id, created_at DESC);

-- 3. Configurable Promotion Criteria & Compliance Settings (Singleton config row)
CREATE TABLE IF NOT EXISTS public.growth_network_settings (
  id text PRIMARY KEY DEFAULT 'default',
  min_referrals_for_partner integer NOT NULL DEFAULT 5,
  min_referrals_for_manager integer NOT NULL DEFAULT 25,
  min_active_associates_for_manager integer NOT NULL DEFAULT 3,
  compensation_live_enabled boolean NOT NULL DEFAULT true,
  compliance_reviewed_at timestamp with time zone,
  updated_by text,
  updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

INSERT INTO public.growth_network_settings (
  id, min_referrals_for_partner, min_referrals_for_manager, min_active_associates_for_manager, compensation_live_enabled, updated_by
)
VALUES ('default', 5, 25, 3, true, 'system')
ON CONFLICT (id) DO NOTHING;

-- =========================================================================
-- STRICT ROW LEVEL SECURITY (RLS)
-- =========================================================================
ALTER TABLE public.growth_promotion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_network_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Partners read own promotion requests" ON public.growth_promotion_requests;
DROP POLICY IF EXISTS "Admins manage promotion requests" ON public.growth_promotion_requests;
CREATE POLICY "Partners read own promotion requests" ON public.growth_promotion_requests
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.growth_partners gp
      WHERE gp.auth_id = auth.uid() AND gp.id = growth_promotion_requests.partner_id
    )
  );
CREATE POLICY "Admins manage promotion requests" ON public.growth_promotion_requests
  FOR ALL USING (
    auth.jwt() ->> 'email' IN ('ceo@dakhedusolutions.in', 'dakhedusolution@gmail.com', 'admin@dakhedusolutions.in')
  );

DROP POLICY IF EXISTS "Authenticated read network settings" ON public.growth_network_settings;
DROP POLICY IF EXISTS "Admins manage network settings" ON public.growth_network_settings;
CREATE POLICY "Authenticated read network settings" ON public.growth_network_settings
  FOR SELECT USING (auth.uid() IS NOT NULL);
CREATE POLICY "Admins manage network settings" ON public.growth_network_settings
  FOR ALL USING (
    auth.jwt() ->> 'email' IN ('ceo@dakhedusolutions.in', 'dakhedusolution@gmail.com', 'admin@dakhedusolutions.in')
  );
