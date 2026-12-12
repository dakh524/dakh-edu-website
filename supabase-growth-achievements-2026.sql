-- =============================================================================
-- DAKH Growth Hub — Automated Certificate of Achievement (2026)
-- Non-destructive migration. Preserves all existing tables, records & policies.
-- =============================================================================

-- 1. Sequence for globally unique sequential achievement certificate numbers
CREATE SEQUENCE IF NOT EXISTS public.growth_achievement_cert_seq
  START WITH 1
  INCREMENT BY 1
  NO MINVALUE
  NO MAXVALUE
  CACHE 1;

-- 2. Main table storing issued Certificates of Achievement (one per member per type)
CREATE TABLE IF NOT EXISTS public.growth_achievement_certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL REFERENCES public.growth_partners(id) ON DELETE RESTRICT,
  certificate_id text NOT NULL UNIQUE,
  recipient_name text NOT NULL,
  issue_date timestamptz NOT NULL DEFAULT now(),
  achievement_type text NOT NULL DEFAULT 'certificate_of_achievement',
  milestone_threshold integer NOT NULL DEFAULT 10,
  verified_referrals_at_issue integer NOT NULL DEFAULT 10,
  status text NOT NULL DEFAULT 'Issued' CHECK (status IN ('Issued', 'Revoked')),
  celebration_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_growth_achievement_member_type UNIQUE (member_id, achievement_type)
);

CREATE INDEX IF NOT EXISTS idx_growth_achievement_member
  ON public.growth_achievement_certificates (member_id);

CREATE INDEX IF NOT EXISTS idx_growth_achievement_cert_id_lower
  ON public.growth_achievement_certificates (lower(certificate_id));

-- 3. Strict Row Level Security (no anonymous reads/writes; backend uses service-role)
ALTER TABLE public.growth_achievement_certificates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "growth_achievement_owner_select" ON public.growth_achievement_certificates;
CREATE POLICY "growth_achievement_owner_select"
  ON public.growth_achievement_certificates
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.growth_partners gp
      WHERE gp.id = growth_achievement_certificates.member_id
        AND gp.auth_id = auth.uid()
    )
  );

-- 4. Atomic concurrency-safe certificate issuance function
--    Guarantees:
--    - Only ONE certificate per (member_id, achievement_type) even under simultaneous requests
--    - Never regenerates certificate_id or issue_date once issued
--    - Safe sequential ID: DES/GROWTH/YYYY/000001
CREATE OR REPLACE FUNCTION public.issue_growth_achievement_certificate(
  p_member_id uuid,
  p_recipient_name text,
  p_verified_referrals integer DEFAULT 10,
  p_achievement_type text DEFAULT 'certificate_of_achievement',
  p_milestone_threshold integer DEFAULT 10
)
RETURNS public.growth_achievement_certificates
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.growth_achievement_certificates;
  v_seq bigint;
  v_year text;
  v_cert_id text;
  v_inserted public.growth_achievement_certificates;
BEGIN
  -- Fast path: return existing immutable certificate if already issued
  SELECT * INTO v_existing
  FROM public.growth_achievement_certificates
  WHERE member_id = p_member_id
    AND achievement_type = p_achievement_type
  LIMIT 1;

  IF FOUND THEN
    RETURN v_existing;
  END IF;

  -- Advisory transaction lock scoped to this member + achievement type to prevent sequence waste & races
  PERFORM pg_advisory_xact_lock(hashtext(p_member_id::text || ':' || p_achievement_type));

  SELECT * INTO v_existing
  FROM public.growth_achievement_certificates
  WHERE member_id = p_member_id
    AND achievement_type = p_achievement_type
  LIMIT 1;

  IF FOUND THEN
    RETURN v_existing;
  END IF;

  v_seq := nextval('public.growth_achievement_cert_seq');
  v_year := to_char(timezone('Asia/Kolkata', now()), 'YYYY');
  v_cert_id := 'DES/GROWTH/' || v_year || '/' || lpad(v_seq::text, 6, '0');

  INSERT INTO public.growth_achievement_certificates (
    member_id,
    certificate_id,
    recipient_name,
    issue_date,
    achievement_type,
    milestone_threshold,
    verified_referrals_at_issue,
    status
  )
  VALUES (
    p_member_id,
    v_cert_id,
    trim(p_recipient_name),
    now(),
    p_achievement_type,
    p_milestone_threshold,
    p_verified_referrals,
    'Issued'
  )
  ON CONFLICT (member_id, achievement_type) DO NOTHING
  RETURNING * INTO v_inserted;

  IF FOUND THEN
    RETURN v_inserted;
  END IF;

  SELECT * INTO v_existing
  FROM public.growth_achievement_certificates
  WHERE member_id = p_member_id
    AND achievement_type = p_achievement_type
  LIMIT 1;

  RETURN v_existing;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_growth_achievement_certificate(uuid, text, integer, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_growth_achievement_certificate(uuid, text, integer, text, integer) TO service_role;
