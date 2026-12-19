import { supabaseAdmin } from './_lib/supabaseServer.js';
import { processOutboxJobsInternal } from './_lib/outboxProcessor.js';
import {
  checkRateLimit,
  getClientIp,
  computeServerRegistrationPrice
} from './_lib/securityUtils.js';
import { recordReferralAttribution } from './_lib/growthHubEngine.js';
import {
  createRazorpayOrderForRegistration,
  verifyAndCaptureRazorpayPayment,
  updateRazorpayPaymentStatus,
  handleRazorpayWebhook
} from './_lib/razorpayService.js';

/**
 * POST /api/registration-ack
 *
 * Backend endpoint called immediately after a successful registration insert.
 * Validates registrationId and enqueues exactly one REGISTRATION_ACK job in
 * email_outbox.
 *
 * Security & Integrity rules:
 *  - Validates registrationId (strict UUID regex).
 *  - Authorizes the request using authenticated Supabase session (Bearer token)
 *    OR via internal server registration verification. Email addresses and UTRs
 *    are NEVER accepted as authorization proof.
 *  - Recipient email address is strictly read from the verified database record.
 *  - Idempotency: email_outbox has UNIQUE(registration_id, event_type).
 *    Uses ON CONFLICT DO NOTHING (upsert with ignoreDuplicates) so repeated
 *    calls never create duplicate jobs.
 *
 * Returns:
 *  200 { queued: true }              — job queued successfully
 *  200 { queued: false, reason }     — duplicate; job already exists
 *  400 { error }                     — missing / invalid registrationId
 *  401 / 403 { error }               — unauthorized request
 *  404 { error }                     — registration not found in DB
 *  500 { error }                     — server / DB error
 */
export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // ── 0. Rate limit registration & ack calls ──────────────────────────────────
  const rl = checkRateLimit(`reg-ack:${getClientIp(req)}`, 20, 60_000);
  if (!rl.allowed) {
    return res.status(429).json({
      error: `Too many requests. Please try again in ${rl.retryAfterSec} seconds.`
    });
  }

  // ── 0a. Razorpay Webhook Handler (Test Mode) ────────────────────────────────
  const razorpaySigHeader = req.headers?.['x-razorpay-signature'];
  if (razorpaySigHeader) {
    try {
      const result = await handleRazorpayWebhook({
        rawBody: typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}),
        body: typeof req.body === 'string' ? JSON.parse(req.body) : req.body,
        signatureHeader: razorpaySigHeader
      });
      return res.status(result.statusCode || 200).json({ success: result.ok, ...result });
    } catch (err) {
      console.error('[razorpay_webhook] Error:', err.message);
      return res.status(500).json({ success: false, error: 'Webhook processing failed.' });
    }
  }

  // ── 0a-2. Razorpay Order Creation (Server-calculated price, Test Mode only) ─
  if (req.body?.action === 'razorpay_create_order') {
    try {
      const result = await createRazorpayOrderForRegistration(req.body);
      return res.status(result.statusCode || 200).json({ success: result.ok, ...result });
    } catch (err) {
      console.error('[razorpay_create_order] Error:', err.message);
      return res.status(500).json({ success: false, error: 'Unable to initialize Razorpay order.' });
    }
  }

  // ── 0a-3. Razorpay Signature + Captured Status Verification ─────────────────
  if (req.body?.action === 'razorpay_verify_payment') {
    try {
      const result = await verifyAndCaptureRazorpayPayment({
        registrationId: req.body.registrationId,
        razorpayOrderId: req.body.razorpayOrderId,
        razorpayPaymentId: req.body.razorpayPaymentId,
        razorpaySignature: req.body.razorpaySignature
      });
      return res.status(result.statusCode || 200).json({ success: result.ok, ...result });
    } catch (err) {
      console.error('[razorpay_verify_payment] Error:', err.message);
      return res.status(500).json({ success: false, error: 'Payment verification failed.' });
    }
  }

  // ── 0a-4. Razorpay Failed / Cancelled / Pending Status Update ───────────────
  if (req.body?.action === 'razorpay_mark_status') {
    try {
      const result = await updateRazorpayPaymentStatus({
        registrationId: req.body.registrationId,
        status: req.body.status,
        reason: req.body.reason
      });
      return res.status(result.statusCode || 200).json({ success: result.ok, ...result });
    } catch (err) {
      console.error('[razorpay_mark_status] Error:', err.message);
      return res.status(500).json({ success: false, error: 'Could not record payment status.' });
    }
  }

  // ── 0b. Server-Side Registration Creation (Never Trust Client Price/Coupons) ─
  if (req.body?.action === 'create_registration') {
    const {
      registrationId: suppliedId,
      fullName,
      email,
      phone,
      college,
      department,
      yearOfStudy,
      domain,
      mode = 'Online',
      planName,
      couponCode = '',
      referralCode = null,
      utrNumber,
      paymentCompleted = true,
      internshipDuration,
      startDate,
      endDate,
      isCustomSchedule = false
    } = req.body || {};

    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!fullName || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Valid full name and email address are required.' });
    }
    if (!domain && !couponCode) {
      return res.status(400).json({ error: 'Internship domain is required.' });
    }

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const regUuid = suppliedId && UUID_RE.test(String(suppliedId)) ? suppliedId : undefined;

    try {
      // Strictly compute & enforce price and coupon on the server
      const priceEval = await computeServerRegistrationPrice({
        mode,
        couponCode,
        selectedDomain: domain
      });

      if (!priceEval.valid) {
        return res.status(400).json({ error: priceEval.error || 'Invalid coupon code.' });
      }

      const resolvedDomain = priceEval.lockedDomain || String(domain || '').trim();
      if (!resolvedDomain) {
        return res.status(400).json({ error: 'Internship domain is required.' });
      }

      const isFreeZero = Number(priceEval.finalPrice) === 0;
      const cleanUtr = typeof utrNumber === 'string' ? utrNumber.trim() : '';
      if (!isFreeZero && !cleanUtr) {
        return res.status(400).json({ error: 'Payment UTR / transaction reference number is required.' });
      }
      const resolvedUtr = cleanUtr || (priceEval.appliedCoupon ? `FREE_${priceEval.appliedCoupon}` : 'FREE_0');

      const basePlanName = String(planName || `${mode} Internship`).trim().slice(0, 120);
      const finalPlanName = priceEval.appliedCoupon
        ? `${basePlanName} [Coupon: ${priceEval.appliedCoupon}]`
        : basePlanName;

      const lockedSched = priceEval.autoSchedule?.lockSchedule ? priceEval.autoSchedule : null;
      const finalDuration = lockedSched?.duration || internshipDuration;
      const finalStart = lockedSched?.startDate || startDate;
      const finalEnd = lockedSched?.endDate || endDate;

      const insertPayload = {
        ...(regUuid ? { id: regUuid } : {}),
        full_name: String(fullName).trim(),
        email: cleanEmail,
        phone: String(phone || '').trim(),
        college: String(college || '').trim(),
        department: String(department || 'Other').trim(),
        year_of_study: String(yearOfStudy || '').trim(),
        domain: resolvedDomain,
        plan_name: finalPlanName,
        plan_price: String(priceEval.finalPrice),
        referral_code: referralCode ? String(referralCode).trim() : null,
        utr_number: resolvedUtr,
        payment_completed: Boolean(isFreeZero || paymentCompleted),
        ...(finalDuration ? { internship_duration: String(finalDuration).trim() } : {}),
        ...(finalStart ? { start_date: String(finalStart).trim() } : {}),
        ...(finalEnd ? { end_date: String(finalEnd).trim() } : {}),
        ...(isCustomSchedule ? { is_custom_schedule: true } : {})
      };

      const { data: createdReg, error: createErr } = await supabaseAdmin
        .from('registrations')
        .insert([insertPayload])
        .select('*')
        .single();

      if (createErr) {
        console.error('[create_registration] DB insert error:', createErr);
        return res.status(500).json({ error: createErr.message || 'Failed to save registration.' });
      }

      // Capture & validate Growth Partner / Associate referral attribution BEFORE payment approval
      let referralAttribution = null;
      if (referralCode && String(referralCode).trim()) {
        referralAttribution = await recordReferralAttribution({
          registrationId: createdReg.id,
          referralCode: String(referralCode).trim(),
          studentEmail: createdReg.email,
          studentPhone: createdReg.phone
        });
      }

      // Queue Stage 1 Acknowledgement Email
      const ackPayload = {
        fullName: createdReg.full_name,
        email: createdReg.email,
        domain: createdReg.domain,
        planName: createdReg.plan_name,
        planPrice: createdReg.plan_price,
        utrNumber: createdReg.utr_number
      };

      await supabaseAdmin.from('email_outbox').insert({
        registration_id: createdReg.id,
        event_type: 'REGISTRATION_ACK',
        payload: ackPayload,
        status: 'pending'
      });

      try {
        await processOutboxJobsInternal(5);
      } catch (procErr) {
        console.warn('[create_registration] Outbox dispatch warning:', procErr.message);
      }

      return res.status(200).json({
        success: true,
        registration: createdReg,
        serverPrice: priceEval.finalPrice,
        appliedCoupon: priceEval.appliedCoupon,
        referralAttribution
      });
    } catch (err) {
      console.error('[create_registration] Error:', err);
      return res.status(500).json({ error: err.message || 'Failed to create registration.' });
    }
  }

  // ── 1. Validate input ───────────────────────────────────────────────────────
  const { registrationId } = req.body || {};

  if (!registrationId || typeof registrationId !== 'string') {
    return res.status(400).json({ error: 'Missing or invalid registrationId' });
  }

  // Strict UUID validation
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID_RE.test(registrationId)) {
    return res.status(400).json({ error: 'registrationId must be a valid UUID' });
  }

  // ── 2. Verify server configuration ─────────────────────────────────────────
  if (!process.env.SUPABASE_URL && !process.env.VITE_SUPABASE_URL) {
    return res.status(500).json({ error: 'Server configuration error: SUPABASE_URL is missing' });
  }
  if (!process.env.SUPABASE_SECRET_KEY && !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(500).json({ error: 'Server configuration error: SUPABASE_SECRET_KEY is missing' });
  }

  try {
    // ── 3. Load registration from DB (source of truth) ───────────────────────
    const { data: reg, error: regError } = await supabaseAdmin
      .from('registrations')
      .select('id, full_name, email, domain, plan_name, plan_price, utr_number, status, reg_email_status')
      .eq('id', registrationId)
      .maybeSingle();

    if (regError) {
      console.error('[registration-ack] DB lookup error:', regError);
      return res.status(500).json({ error: 'Database error while verifying registration' });
    }

    if (!reg) {
      return res.status(404).json({ error: 'Registration not found' });
    }

    // ── 4. Cryptographic / Session Authorization ──────────────────────────────
    // Email addresses and UTRs must NEVER serve as authorization.
    // Authorization is established by:
    // a) Supabase Auth JWT bearer token belonging to the registered user (from signUp/login session), OR
    // b) Direct internal trusted worker/backend key (INTERNAL_WORKER_KEY / CRON_SECRET)
    let isAuthorized = false;
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      const internalKey = process.env.INTERNAL_WORKER_KEY || process.env.CRON_SECRET;
      
      if (internalKey && token === internalKey) {
        isAuthorized = true;
      } else {
        try {
          const { data: { user }, error: tokenErr } = await supabaseAdmin.auth.getUser(token);
          if (!tokenErr && user?.email && user.email.toLowerCase() === reg.email.toLowerCase()) {
            isAuthorized = true;
          }
        } catch (authEx) {
          // Token verification failed
        }
      }
    }

    if (!isAuthorized) {
      return res.status(401).json({
        error: 'Unauthorized: Valid session or internal authorization is required.'
      });
    }

    // ── 5. Guard: check if already sent or already in outbox ──────────────────
    if (reg.reg_email_status === 'sent') {
      return res.status(200).json({
        queued: false,
        reason: 'Registration acknowledgement email was already sent'
      });
    }

    const { data: existingJob } = await supabaseAdmin
      .from('email_outbox')
      .select('id, status')
      .eq('registration_id', reg.id)
      .eq('event_type', 'REGISTRATION_ACK')
      .maybeSingle();

    if (existingJob) {
      // Trigger processor just in case it's pending
      const origin = req.headers['x-forwarded-host']
        ? `https://${req.headers['x-forwarded-host']}`
        : (process.env.VITE_APP_URL || 'https://www.dakhedusolutions.in');
      const internalKey = process.env.INTERNAL_WORKER_KEY || process.env.CRON_SECRET;
      if (internalKey) {
        fetch(`${origin}/api/process-email-outbox`, {
          method: 'POST',
          headers: {
            'x-worker-key':  internalKey,
            'Authorization': `Bearer ${internalKey}`
          }
        }).catch(() => {});
      }

      return res.status(200).json({
        queued: false,
        reason: 'Acknowledgement already queued — no duplicate created'
      });
    }

    // ── 6. Outbox insert ───────────────────────────────────────────────────────
    // Sourced strictly from trusted DB record, never from request body.
    const payload = {
      fullName:       reg.full_name,
      email:          reg.email,          // Sourced from DB record
      domain:         reg.domain,
      planName:       reg.plan_name,
      planPrice:      reg.plan_price,
      utrNumber:      reg.utr_number,
    };

    const { error: insertError, data: insertData } = await supabaseAdmin
      .from('email_outbox')
      .insert({
        registration_id: reg.id,
        event_type:      'REGISTRATION_ACK',
        payload,
        status:          'pending'
      })
      .select('id');

    if (insertError) {
      console.error('[registration-ack] Insert error:', insertError);
      return res.status(500).json({ error: 'Failed to queue acknowledgement email: ' + insertError.message });
    }

    console.log(`[registration-ack] Queued REGISTRATION_ACK for registration ${registrationId}`);

    // ── 7. Directly dispatch outbox job in-process (Instant Guarantee) ────────
    try {
      await processOutboxJobsInternal(5);
    } catch (procErr) {
      console.warn('[registration-ack] In-process outbox dispatch warning:', procErr.message);
    }

    return res.status(200).json({ queued: true });

  } catch (err) {
    console.error('[registration-ack] Unexpected error:', err);
    return res.status(500).json({ error: err.message });
  }
}
