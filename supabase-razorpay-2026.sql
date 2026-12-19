-- =============================================================================
-- DAKH Edu Solutions — Razorpay Standard Checkout Metadata (2026)
-- Non-destructive migration. Preserves all existing registrations & manual UTR.
-- =============================================================================

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS payment_gateway text NOT NULL DEFAULT 'manual_utr',
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS razorpay_order_id text,
  ADD COLUMN IF NOT EXISTS razorpay_payment_id text,
  ADD COLUMN IF NOT EXISTS razorpay_signature_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS razorpay_method text,
  ADD COLUMN IF NOT EXISTS paid_at timestamptz;

-- Backfill existing paid manual UTR rows cleanly (non-destructive)
UPDATE public.registrations
SET payment_status = 'manual_submitted'
WHERE payment_gateway = 'manual_utr'
  AND payment_completed = true
  AND payment_status = 'pending';

-- Prevent duplicate Razorpay orders or duplicate captured payments
CREATE UNIQUE INDEX IF NOT EXISTS ux_registrations_razorpay_order_id
  ON public.registrations (razorpay_order_id)
  WHERE razorpay_order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_registrations_razorpay_payment_id
  ON public.registrations (razorpay_payment_id)
  WHERE razorpay_payment_id IS NOT NULL;
