import crypto from 'node:crypto';
import { supabaseAdmin } from './supabaseServer.js';
import { computeServerRegistrationPrice, constantTimeEqual } from './securityUtils.js';
import { recordReferralAttribution, creditCommissionForApprovedRegistration } from './growthHubEngine.js';
import { processOutboxJobsInternal } from './outboxProcessor.js';

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';

// In-memory simulation ledger for Test Mode (NEVER writes to shared production Supabase DB)
const SIMULATED_REGISTRATIONS = new Map();
const SIMULATED_PROCESSED_PAYMENTS = new Map();

/**
 * Reads Razorpay backend credentials strictly from server environment variables.
 * Supports Production Live Mode (rzp_live_*) and Test Mode (rzp_test_*).
 */
export function getRazorpayConfig(env = process.env) {
  const keyId = String(env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = String(env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = String(env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  if (!keyId || !keySecret) {
    return {
      ok: false,
      statusCode: 503,
      code: 'RAZORPAY_NOT_CONFIGURED',
      error: 'Razorpay payment gateway is not configured on the server. Please use Manual UPI / UTR fallback.'
    };
  }

  const isLive = keyId.startsWith('rzp_live_');
  const isTest = keyId.startsWith('rzp_test_');
  if (!isLive && !isTest) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_KEY_PREFIX',
      error: 'Invalid Razorpay Key ID format. Expected rzp_live_* or rzp_test_*.'
    };
  }

  // Strict Production guard: Vercel Production accepts ONLY Live Mode (rzp_live_*) credentials
  if (isTest && String(env.VERCEL_ENV || '').toLowerCase() === 'production') {
    return {
      ok: false,
      statusCode: 403,
      code: 'TEST_MODE_DISABLED_IN_PRODUCTION',
      error: 'Production accepts only Razorpay Live Mode (rzp_live_*) credentials.'
    };
  }

  return {
    ok: true,
    keyId,
    keySecret,
    webhookSecret,
    mode: isLive ? 'live' : 'test',
    testMode: isTest
  };
}

// Backward-compatible alias
export const getRazorpayTestConfig = getRazorpayConfig;

/**
 * Guard: Never write Razorpay Test Mode payment data to Production deployment DB.
 */
export function assertTestModeDbIsolation(cfg, env = process.env) {
  if (cfg?.testMode && String(env.VERCEL_ENV || '').toLowerCase() === 'production') {
    return {
      ok: false,
      statusCode: 403,
      code: 'TEST_MODE_PRODUCTION_DB_BLOCKED',
      error: 'Test Mode payments are blocked on Production to prevent writing test data to the production database.'
    };
  }
  return { ok: true };
}

/**
 * Verifies Razorpay Checkout HMAC-SHA256 signature (order_id|payment_id) in constant time.
 */
export function verifyRazorpaySignature({ orderId, paymentId, signature, secret }) {
  if (!orderId || !paymentId || !signature || !secret) return false;
  const expected = crypto
    .createHmac('sha256', String(secret))
    .update(`${String(orderId)}|${String(paymentId)}`)
    .digest('hex');
  return constantTimeEqual(expected, String(signature).trim());
}

/**
 * Verifies Razorpay Webhook x-razorpay-signature header in constant time.
 */
export function verifyRazorpayWebhookSignature({ rawBody, signatureHeader, webhookSecret }) {
  if (!rawBody || !signatureHeader || !webhookSecret) return false;
  const bodyStr = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody);
  const expected = crypto
    .createHmac('sha256', String(webhookSecret))
    .update(bodyStr)
    .digest('hex');
  return constantTimeEqual(expected, String(signatureHeader).trim());
}

function buildBasicAuthHeader(keyId, keySecret) {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64')}`;
}

/**
 * Safe DB insert/update helper that gracefully strips optional Razorpay columns
 * if supabase-razorpay-2026.sql hasn't been executed yet.
 */
async function safeRegistrationInsert(payload, client = supabaseAdmin) {
  const first = await client.from('registrations').insert([payload]).select('*').single();
  if (!first.error) return first;

  if (first.error.code === '42703' || /column .* does not exist/i.test(first.error.message || '')) {
    const fallback = { ...payload };
    delete fallback.payment_gateway;
    delete fallback.payment_status;
    delete fallback.razorpay_order_id;
    delete fallback.razorpay_payment_id;
    delete fallback.razorpay_signature_verified;
    delete fallback.razorpay_method;
    delete fallback.paid_at;
    return client.from('registrations').insert([fallback]).select('*').single();
  }
  return first;
}

async function safeRegistrationUpdate(regId, patch, client = supabaseAdmin) {
  const first = await client.from('registrations').update(patch).eq('id', regId).select('*').single();
  if (!first.error) return first;

  if (first.error.code === '42703' || /column .* does not exist/i.test(first.error.message || '')) {
    const fallback = { ...patch };
    delete fallback.payment_gateway;
    delete fallback.payment_status;
    delete fallback.razorpay_order_id;
    delete fallback.razorpay_payment_id;
    delete fallback.razorpay_signature_verified;
    delete fallback.razorpay_method;
    delete fallback.paid_at;
    return client.from('registrations').update(fallback).eq('id', regId).select('*').single();
  }
  return first;
}

/**
 * Step 1: Server-side Order Creation
 * - Recomputes authoritative price, coupon, and domain on the backend.
 * - Prevents duplicate paid registrations for the same email + domain.
 * - Calls Razorpay Orders API (Test Mode only).
 * - Creates a pending unpaid registration record linked to razorpay_order_id.
 */
export async function createRazorpayOrderForRegistration(
  body,
  { client = supabaseAdmin, fetchImpl = fetch, env = process.env, priceEvaluator = computeServerRegistrationPrice } = {}
) {
  const cfg = getRazorpayConfig(env);
  if (!cfg.ok) return cfg;
  const iso = assertTestModeDbIsolation(cfg, env);
  if (!iso.ok) return iso;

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
    internshipDuration,
    startDate,
    endDate
  } = body || {};

  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !fullName) {
    return { ok: false, statusCode: 400, error: 'Valid full name and email address are required.' };
  }

  // 1. Authoritative backend price & coupon evaluation
  const priceEval = await priceEvaluator({
    mode,
    couponCode,
    selectedDomain: domain
  });

  if (!priceEval.valid) {
    return { ok: false, statusCode: 400, error: priceEval.error || 'Invalid coupon code.' };
  }

  const resolvedDomain = priceEval.lockedDomain || String(domain || '').trim();
  if (!resolvedDomain) {
    return { ok: false, statusCode: 400, error: 'Internship domain is required.' };
  }

  const finalPrice = Math.max(0, Math.round(Number(priceEval.finalPrice) || 0));
  if (finalPrice <= 0) {
    return {
      ok: false,
      statusCode: 400,
      code: 'ZERO_AMOUNT_NO_RAZORPAY',
      error: 'Final amount is ₹0. Please submit your free registration directly without Razorpay.'
    };
  }

  // 2. Prevent duplicate already-paid registration for same email + domain
  const { data: existingPaid } = await client
    .from('registrations')
    .select('id, status, payment_completed, utr_number')
    .ilike('email', cleanEmail)
    .ilike('domain', resolvedDomain)
    .eq('payment_completed', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingPaid?.id) {
    return {
      ok: false,
      statusCode: 409,
      code: 'DUPLICATE_PAID_REGISTRATION',
      error: `A paid registration already exists for ${cleanEmail} in ${resolvedDomain}. Please check your email or contact support.`
    };
  }

  const amountPaise = finalPrice * 100;
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const rawUuid = suppliedId && UUID_RE.test(String(suppliedId)) ? suppliedId : crypto.randomUUID();
  const regUuid = cfg.testMode ? `sim_${rawUuid}` : rawUuid;
  const receipt = `dakh_${rawUuid.replace(/-/g, '').slice(0, 24)}`;

  // 3. Create Razorpay Order on the backend
  const orderRes = await fetchImpl(`${RAZORPAY_API_BASE}/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: buildBasicAuthHeader(cfg.keyId, cfg.keySecret)
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt,
      notes: {
        registration_id: regUuid,
        student_email: cleanEmail,
        domain: resolvedDomain,
        mode: String(mode || 'Online'),
        coupon: priceEval.appliedCoupon || '',
        referral_code: referralCode ? String(referralCode).trim() : '',
        expected_paise: String(amountPaise),
        test_mode: cfg.testMode ? 'true' : 'false'
      }
    })
  });

  const orderJson = await orderRes.json().catch(() => ({}));
  if (!orderRes.ok || !orderJson?.id) {
    return {
      ok: false,
      statusCode: 502,
      error: orderJson?.error?.description || 'Failed to create Razorpay order. Please try again or use Manual UPI.'
    };
  }

  const basePlanName = String(planName || `${mode} Internship`).trim().slice(0, 120);
  const couponTag = priceEval.appliedCoupon ? ` [Coupon: ${priceEval.appliedCoupon}]` : '';
  const finalPlanName = `${basePlanName}${couponTag}`;
  const lockedSched = priceEval.autoSchedule?.lockSchedule ? priceEval.autoSchedule : null;

  const insertPayload = {
    id: regUuid,
    full_name: String(fullName).trim(),
    email: cleanEmail,
    phone: String(phone || '').trim(),
    college: String(college || '').trim(),
    department: String(department || '').trim(),
    year_of_study: String(yearOfStudy || '').trim(),
    domain: resolvedDomain,
    mode: String(mode || 'Online').trim(),
    plan_name: finalPlanName,
    plan_price: String(finalPrice),
    referral_code: referralCode ? String(referralCode).trim() : null,
    utr_number: `RZP_PENDING_${orderJson.id}`,
    payment_completed: false,
    payment_gateway: 'razorpay',
    payment_status: 'created',
    razorpay_order_id: orderJson.id,
    razorpay_signature_verified: false,
    ...(lockedSched?.duration || internshipDuration ? { internship_duration: String(lockedSched?.duration || internshipDuration).trim() } : {}),
    ...(lockedSched?.startDate || startDate ? { start_date: String(lockedSched?.startDate || startDate).trim() } : {}),
    ...(lockedSched?.endDate || endDate ? { end_date: String(lockedSched?.endDate || endDate).trim() } : {}),
    status: 'Pending'
  };

  // TEST MODE ISOLATION: Never write test registrations to the shared production Supabase DB
  if (cfg.testMode) {
    SIMULATED_REGISTRATIONS.set(regUuid, { ...insertPayload, simulated_db: true });
    return {
      ok: true,
      statusCode: 200,
      testMode: true,
      simulatedDb: true,
      keyId: cfg.keyId, // Public Key ID only — NEVER keySecret!
      orderId: orderJson.id,
      amountPaise,
      currency: 'INR',
      serverPrice: finalPrice,
      appliedCoupon: priceEval.appliedCoupon || null,
      registrationId: regUuid,
      domain: resolvedDomain
    };
  }

  const { data: createdReg, error: regErr } = await safeRegistrationInsert(insertPayload, client);
  if (regErr || !createdReg) {
    return { ok: false, statusCode: 500, error: regErr?.message || 'Failed to initialize registration record.' };
  }

  return {
    ok: true,
    statusCode: 200,
    testMode: false,
    simulatedDb: false,
    keyId: cfg.keyId, // Public Key ID only — NEVER keySecret!
    orderId: orderJson.id,
    amountPaise,
    currency: 'INR',
    serverPrice: finalPrice,
    appliedCoupon: priceEval.appliedCoupon || null,
    registrationId: createdReg.id,
    domain: resolvedDomain
  };
}

/**
 * Helper: Finalize verified captured Razorpay payment idempotently
 * (used by both Checkout verify endpoint and payment.captured Webhook handler).
 * - In Test Mode: simulates offer letter delivery without sending real emails or crediting real commissions.
 * - In Live Mode (future): atomically approves, generates/queues official Offer Letter via existing
 *   approve_registration_and_enqueue_email + email_outbox + processOutboxJobsInternal, and credits
 *   referral commissions idempotently. Failed deliveries are safely retried by email_outbox / Admin Retry.
 */
async function finalizeCapturedRegistration({
  registration,
  razorpayOrderId,
  razorpayPaymentId,
  paymentMethod = null,
  testMode = true,
  client = supabaseAdmin,
  triggerOutbox = true,
  outboxRunner = processOutboxJobsInternal,
  referralRecorder = recordReferralAttribution,
  commissionCreditor = creditCommissionForApprovedRegistration
}) {
  // Idempotent guard: already finalized & offer letter already delivered/simulated
  const alreadyDelivered = ['sent', 'simulated_test'].includes(registration.approval_email_status);
  if (registration.payment_completed && registration.utr_number === razorpayPaymentId && alreadyDelivered) {
    return {
      ok: true,
      alreadyProcessed: true,
      registration,
      offerLetterDelivery: {
        mode: testMode ? 'simulated_test' : 'live',
        status: registration.approval_email_status,
        delivered: true,
        simulated: registration.approval_email_status === 'simulated_test',
        realEmailSent: registration.approval_email_status === 'sent',
        realCommissionCredited: !testMode
      }
    };
  }

  const nowIso = new Date().toISOString();
  const basePaymentPatch = {
    utr_number: razorpayPaymentId,
    payment_completed: true,
    payment_gateway: 'razorpay',
    payment_status: 'captured',
    razorpay_order_id: razorpayOrderId,
    razorpay_payment_id: razorpayPaymentId,
    razorpay_signature_verified: true,
    razorpay_method: paymentMethod || null,
    paid_at: nowIso
  };

  // TEST MODE SIMULATION: NEVER write to shared production Supabase DB, NEVER send real emails or credit real commissions
  if (testMode) {
    const simulatedReg = {
      ...registration,
      ...basePaymentPatch,
      status: 'Approved',
      reg_email_status: 'simulated_test',
      approval_email_status: 'simulated_test',
      simulated_db: true
    };
    if (registration.id) SIMULATED_REGISTRATIONS.set(registration.id, simulatedReg);
    if (razorpayPaymentId) SIMULATED_PROCESSED_PAYMENTS.set(razorpayPaymentId, simulatedReg);

    return {
      ok: true,
      alreadyProcessed: false,
      simulatedDb: true,
      registration: simulatedReg,
      referralAttribution: registration.referral_code
        ? { simulated: true, referralCode: registration.referral_code, realCommissionCredited: false }
        : null,
      offerLetterDelivery: {
        mode: 'simulated_test',
        status: 'simulated_test',
        delivered: true,
        simulated: true,
        dbWriteSkipped: true,
        realEmailSent: false,
        realCommissionCredited: false,
        message: 'Test Mode: Registration & offer letter delivery simulated in memory (zero DB writes, zero real emails, zero real commissions).'
      }
    };
  }

  // LIVE MODE AUTOMATED PIPELINE (reuses existing approval RPC, PDF generator & email_outbox)
  const { data: updatedReg, error: updErr } = await safeRegistrationUpdate(
    registration.id,
    basePaymentPatch,
    client
  );

  if (updErr) {
    return { ok: false, statusCode: 500, error: updErr.message || 'Failed to update payment status.' };
  }

  // 1. Idempotently record referral attribution
  let referralAttribution = null;
  if (registration.referral_code) {
    try {
      referralAttribution = await referralRecorder(
        {
          registrationId: registration.id,
          referralCode: registration.referral_code,
          studentName: registration.full_name,
          studentEmail: registration.email,
          studentPhone: registration.phone,
          domain: registration.domain,
          amountPaid: Number(registration.plan_price) || 0
        },
        client
      );
    } catch (refErr) {
      console.warn('[razorpayService] Referral attribution warning:', refErr.message);
    }
  }

  // 2. Atomically approve registration, generate unique intern_number & enqueue idempotent PAYMENT_APPROVED offer letter job
  let offerLetterDelivery = {
    mode: 'live',
    status: 'pending',
    delivered: false,
    simulated: false,
    realEmailSent: false,
    realCommissionCredited: false
  };

  try {
    const { error: rpcErr } = await client.rpc('approve_registration_and_enqueue_email', {
      p_reg_id: registration.id,
      p_admin_id: null,
      p_manual_intern_number: null,
      p_confirmed_duration: registration.internship_duration || null,
      p_confirmed_start_date: registration.start_date || null,
      p_confirmed_end_date: registration.end_date || null
    });

    if (rpcErr) {
      console.warn('[razorpayService] Auto-approval RPC failed (queued for retry):', rpcErr.message);
      await safeRegistrationUpdate(registration.id, { approval_email_status: 'failed' }, client);
      offerLetterDelivery.status = 'failed';
      offerLetterDelivery.error = rpcErr.message;
    } else {
      // 3. Atomically & idempotently credit eligible referral commission (no duplicates)
      try {
        await commissionCreditor(registration.id, 'razorpay-auto');
        offerLetterDelivery.realCommissionCredited = Boolean(registration.referral_code);
      } catch (commErr) {
        console.warn('[razorpayService] Commission credit warning:', commErr.message);
      }

      // 4. Immediately dispatch queued Offer Letter PDF email via existing outbox processor (auto-retries up to 5x on failure)
      if (triggerOutbox) {
        try {
          const outboxRes = await outboxRunner(5);
          if (outboxRes?.failed > 0 && outboxRes?.succeeded === 0) {
            await safeRegistrationUpdate(registration.id, { approval_email_status: 'failed' }, client);
            offerLetterDelivery.status = 'failed';
          } else {
            offerLetterDelivery.status = 'sent';
            offerLetterDelivery.delivered = true;
            offerLetterDelivery.realEmailSent = true;
          }
        } catch (outboxErr) {
          console.warn('[razorpayService] Offer letter dispatch failed (safe retry queued):', outboxErr.message);
          await safeRegistrationUpdate(registration.id, { approval_email_status: 'failed' }, client);
          offerLetterDelivery.status = 'failed';
          offerLetterDelivery.error = outboxErr.message;
        }
      }
    }
  } catch (autoErr) {
    console.warn('[razorpayService] Automated offer letter pipeline error:', autoErr.message);
    await safeRegistrationUpdate(registration.id, { approval_email_status: 'failed' }, client);
    offerLetterDelivery.status = 'failed';
    offerLetterDelivery.error = autoErr.message;
  }

  return {
    ok: true,
    alreadyProcessed: false,
    registration: updatedReg || registration,
    referralAttribution,
    offerLetterDelivery
  };
}

/**
 * Step 2: Verify Razorpay Payment Signature + Fetch Live Payment Status from Razorpay API
 * - Verifies HMAC-SHA256 signature with RAZORPAY_KEY_SECRET.
 * - Fetches payment from Razorpay to verify order_id, amount, currency, and captured status.
 * - Auto-captures if payment is 'authorized', otherwise rejects non-captured payments.
 */
export async function verifyAndCaptureRazorpayPayment(
  { registrationId, razorpayOrderId, razorpayPaymentId, razorpaySignature },
  {
    client = supabaseAdmin,
    fetchImpl = fetch,
    env = process.env,
    triggerOutbox = true,
    outboxRunner = processOutboxJobsInternal,
    referralRecorder = recordReferralAttribution,
    commissionCreditor = creditCommissionForApprovedRegistration
  } = {}
) {
  const cfg = getRazorpayConfig(env);
  if (!cfg.ok) return cfg;
  const iso = assertTestModeDbIsolation(cfg, env);
  if (!iso.ok) return iso;

  if (!registrationId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return { ok: false, statusCode: 400, error: 'Missing required Razorpay verification fields.' };
  }

  // 1. Cryptographic signature verification
  const sigValid = verifyRazorpaySignature({
    orderId: razorpayOrderId,
    paymentId: razorpayPaymentId,
    signature: razorpaySignature,
    secret: cfg.keySecret
  });

  if (!sigValid) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_SIGNATURE',
      error: 'Payment signature verification failed. Please contact support if money was debited.'
    };
  }

  // 2. Load registration record (in Test Mode, use simulated in-memory record — zero DB writes)
  let registration = null;
  if (cfg.testMode && SIMULATED_PROCESSED_PAYMENTS.has(razorpayPaymentId)) {
    const prev = SIMULATED_PROCESSED_PAYMENTS.get(razorpayPaymentId);
    return {
      ok: true,
      statusCode: 200,
      alreadyProcessed: true,
      simulatedDb: true,
      paymentId: razorpayPaymentId,
      orderId: razorpayOrderId,
      registration: prev,
      offerLetterDelivery: {
        mode: 'simulated_test',
        status: 'simulated_test',
        delivered: true,
        simulated: true,
        dbWriteSkipped: true,
        realEmailSent: false,
        realCommissionCredited: false
      }
    };
  }

  if (cfg.testMode && String(registrationId).startsWith('sim_')) {
    registration = SIMULATED_REGISTRATIONS.get(registrationId) || {
      id: registrationId,
      razorpay_order_id: razorpayOrderId,
      payment_completed: false,
      simulated_db: true
    };
  } else {
    const { data: dbReg, error: regErr } = await client
      .from('registrations')
      .select('*')
      .eq('id', registrationId)
      .maybeSingle();

    if (regErr || !dbReg) {
      return { ok: false, statusCode: 404, error: 'Registration record not found.' };
    }
    registration = dbReg;
  }

  // Verify order ID matches stored record (if column exists or pending UTR tag matches)
  const storedOrderId =
    registration.razorpay_order_id ||
    (String(registration.utr_number || '').startsWith('RZP_PENDING_')
      ? String(registration.utr_number).replace('RZP_PENDING_', '')
      : null);

  if (storedOrderId && storedOrderId !== razorpayOrderId) {
    return { ok: false, statusCode: 400, code: 'ORDER_MISMATCH', error: 'Razorpay order ID does not match registration.' };
  }

  // Idempotent short-circuit if already verified & captured
  if (registration.payment_completed && registration.utr_number === razorpayPaymentId) {
    return {
      ok: true,
      statusCode: 200,
      alreadyProcessed: true,
      simulatedDb: Boolean(cfg.testMode),
      paymentId: razorpayPaymentId,
      orderId: razorpayOrderId,
      registration
    };
  }

  // 3. Fetch live payment object from Razorpay API to verify captured status & exact amount
  const payRes = await fetchImpl(`${RAZORPAY_API_BASE}/payments/${encodeURIComponent(razorpayPaymentId)}`, {
    method: 'GET',
    headers: {
      Authorization: buildBasicAuthHeader(cfg.keyId, cfg.keySecret)
    }
  });
  let paymentObj = await payRes.json().catch(() => ({}));
  if (!payRes.ok || !paymentObj?.id) {
    return { ok: false, statusCode: 502, error: 'Could not verify payment status with Razorpay.' };
  }

  // Stateless cross-lambda fallback: if cold serverless instance lacks in-memory record & payment.notes,
  // fetch authoritative Razorpay Order object to verify amount & registration_id binding without shared memory.
  let orderNotes = paymentObj?.notes || {};
  let orderAmountPaise = Number(orderNotes?.expected_paise || 0);
  if (cfg.testMode && !registration.plan_price && !orderAmountPaise) {
    const ordRes = await fetchImpl(`${RAZORPAY_API_BASE}/orders/${encodeURIComponent(razorpayOrderId)}`, {
      method: 'GET',
      headers: {
        Authorization: buildBasicAuthHeader(cfg.keyId, cfg.keySecret)
      }
    });
    const ordObj = await ordRes.json().catch(() => ({}));
    if (ordRes.ok && ordObj?.id) {
      orderNotes = { ...(ordObj.notes || {}), ...orderNotes };
      orderAmountPaise = Number(ordObj.amount || ordObj.notes?.expected_paise || 0);
    }
  }

  // Stateless registration_id <-> order_id binding check
  if (orderNotes?.registration_id && String(orderNotes.registration_id) !== String(registrationId)) {
    return { ok: false, statusCode: 400, code: 'ORDER_MISMATCH', error: 'Order registration ID does not match.' };
  }

  const expectedPaise = registration.plan_price
    ? Math.round((Number(registration.plan_price) || 0) * 100)
    : Number(orderAmountPaise || paymentObj.amount || 0);
  if (paymentObj.order_id !== razorpayOrderId) {
    return { ok: false, statusCode: 400, code: 'ORDER_MISMATCH', error: 'Payment does not belong to this order.' };
  }
  if (paymentObj.currency !== 'INR' || (expectedPaise > 0 && Number(paymentObj.amount) !== expectedPaise)) {
    return { ok: false, statusCode: 400, code: 'AMOUNT_MISMATCH', error: 'Paid amount does not match registration fee.' };
  }

  // If Razorpay left the payment in 'authorized', explicitly capture it server-side
  if (paymentObj.status === 'authorized') {
    const capRes = await fetchImpl(
      `${RAZORPAY_API_BASE}/payments/${encodeURIComponent(razorpayPaymentId)}/capture`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: buildBasicAuthHeader(cfg.keyId, cfg.keySecret)
        },
        body: JSON.stringify({ amount: expectedPaise, currency: 'INR' })
      }
    );
    const capJson = await capRes.json().catch(() => ({}));
    if (capRes.ok && capJson?.status) {
      paymentObj = capJson;
    }
  }

  if (paymentObj.status !== 'captured') {
    if (!cfg.testMode) {
      await safeRegistrationUpdate(
        registration.id,
        {
          payment_status: paymentObj.status || 'pending',
          payment_gateway: 'razorpay'
        },
        client
      );
    }
    return {
      ok: false,
      statusCode: 402,
      code: 'PAYMENT_NOT_CAPTURED',
      paymentStatus: paymentObj.status || 'pending',
      simulatedDb: Boolean(cfg.testMode),
      error: `Payment is currently "${paymentObj.status || 'pending'}" and not yet captured.`
    };
  }

  // Enrich simulated registration with Razorpay notes when lambda cold-started
  if (cfg.testMode && !registration.email) {
    registration = {
      ...registration,
      email: orderNotes?.student_email || paymentObj?.email || 'test@example.com',
      domain: orderNotes?.domain || 'Internship',
      plan_price: String(Math.round(expectedPaise / 100)),
      referral_code: orderNotes?.referral_code || null
    };
  }

  const finalized = await finalizeCapturedRegistration({
    registration,
    razorpayOrderId,
    razorpayPaymentId,
    paymentMethod: paymentObj.method || null,
    testMode: cfg.testMode,
    client,
    triggerOutbox,
    outboxRunner,
    referralRecorder,
    commissionCreditor
  });

  if (!finalized.ok) return finalized;

  return {
    ok: true,
    statusCode: 200,
    alreadyProcessed: finalized.alreadyProcessed,
    paymentId: razorpayPaymentId,
    orderId: razorpayOrderId,
    paymentMethod: paymentObj.method || null,
    paymentStatus: 'captured',
    registration: finalized.registration,
    referralAttribution: finalized.referralAttribution || null,
    offerLetterDelivery: finalized.offerLetterDelivery || null
  };
}

/**
 * Step 3: Record failed, cancelled, or pending payment state (NEVER overwrites an already-paid record).
 */
export async function updateRazorpayPaymentStatus(
  { registrationId, status = 'cancelled', reason = '' },
  { client = supabaseAdmin, env = process.env } = {}
) {
  const allowed = new Set(['failed', 'cancelled', 'pending']);
  const safeStatus = allowed.has(String(status).toLowerCase()) ? String(status).toLowerCase() : 'cancelled';
  if (!registrationId) {
    return { ok: false, statusCode: 400, error: 'Missing registrationId.' };
  }

  // TEST MODE SIMULATION: Never write failed/cancelled test status to production DB
  if (String(registrationId).startsWith('sim_') || String(env.RAZORPAY_KEY_ID || '').startsWith('rzp_test_')) {
    const existingSim = SIMULATED_REGISTRATIONS.get(registrationId);
    if (existingSim?.payment_completed) {
      return { ok: true, statusCode: 200, ignored: true, simulatedDb: true, message: 'Registration is already paid.' };
    }
    if (existingSim) {
      SIMULATED_REGISTRATIONS.set(registrationId, {
        ...existingSim,
        payment_gateway: 'razorpay',
        payment_status: safeStatus,
        utr_number: safeStatus === 'failed' ? 'RZP_FAILED' : safeStatus === 'cancelled' ? 'RZP_CANCELLED' : existingSim.utr_number
      });
    }
    return {
      ok: true,
      statusCode: 200,
      simulatedDb: true,
      paymentStatus: safeStatus,
      reason: String(reason || '').slice(0, 120)
    };
  }

  const { data: reg } = await client
    .from('registrations')
    .select('id, payment_completed, utr_number')
    .eq('id', registrationId)
    .maybeSingle();

  if (!reg) {
    return { ok: false, statusCode: 404, error: 'Registration not found.' };
  }

  if (reg.payment_completed) {
    return { ok: true, statusCode: 200, ignored: true, message: 'Registration is already paid.' };
  }

  await safeRegistrationUpdate(
    reg.id,
    {
      payment_gateway: 'razorpay',
      payment_status: safeStatus,
      utr_number: safeStatus === 'failed' ? 'RZP_FAILED' : safeStatus === 'cancelled' ? 'RZP_CANCELLED' : reg.utr_number
    },
    client
  );

  return {
    ok: true,
    statusCode: 200,
    paymentStatus: safeStatus,
    reason: String(reason || '').slice(0, 120)
  };
}

/**
 * Step 4: Razorpay Webhook Handler (payment.captured, order.paid, payment.failed)
 * - Verifies x-razorpay-signature using RAZORPAY_WEBHOOK_SECRET in constant time.
 * - Verifies payment ID, order ID, captured status, currency (INR), and expected amount.
 * - Securely matches registration by order ID / notes and triggers automated offer letter delivery
 *   (simulated in Test Mode without real emails or commissions).
 */
export async function handleRazorpayWebhook(
  { rawBody, body, signatureHeader },
  {
    client = supabaseAdmin,
    env = process.env,
    triggerOutbox = true,
    outboxRunner = processOutboxJobsInternal,
    referralRecorder = recordReferralAttribution,
    commissionCreditor = creditCommissionForApprovedRegistration,
    forceLiveForUnitTest = false
  } = {}
) {
  const cfg = getRazorpayConfig(env);
  if (!cfg.ok) return cfg;
  const iso = assertTestModeDbIsolation(cfg, env);
  if (!iso.ok) return iso;
  if (!cfg.webhookSecret) {
    return { ok: false, statusCode: 503, error: 'RAZORPAY_WEBHOOK_SECRET is not configured.' };
  }

  const validSig = verifyRazorpayWebhookSignature({
    rawBody: rawBody || JSON.stringify(body || {}),
    signatureHeader,
    webhookSecret: cfg.webhookSecret
  });

  if (!validSig) {
    return { ok: false, statusCode: 401, code: 'INVALID_WEBHOOK_SIGNATURE', error: 'Invalid webhook signature.' };
  }

  const event = String(body?.event || '');
  const paymentEntity = body?.payload?.payment?.entity || null;
  const orderEntity = body?.payload?.order?.entity || null;
  const orderId = paymentEntity?.order_id || orderEntity?.id || null;
  const paymentId = paymentEntity?.id || null;
  const notesRegId = paymentEntity?.notes?.registration_id || orderEntity?.notes?.registration_id || null;

  if (!orderId && !notesRegId) {
    return { ok: true, statusCode: 200, ignored: true, event };
  }

  // Locate registration securely:
  // - In Test Mode (sim_* or no DB record): build/fetch simulated in-memory registration (ZERO DB writes!)
  let registration = null;
  const effectiveTestMode = forceLiveForUnitTest ? false : cfg.testMode;

  if (effectiveTestMode && paymentId && SIMULATED_PROCESSED_PAYMENTS.has(paymentId)) {
    return {
      ok: true,
      statusCode: 200,
      event,
      alreadyProcessed: true,
      simulatedDb: true,
      offerLetterDelivery: {
        mode: 'simulated_test',
        status: 'simulated_test',
        delivered: true,
        simulated: true,
        dbWriteSkipped: true,
        realEmailSent: false,
        realCommissionCredited: false
      }
    };
  }

  if (effectiveTestMode && notesRegId && String(notesRegId).startsWith('sim_')) {
    registration = SIMULATED_REGISTRATIONS.get(notesRegId) || {
      id: notesRegId,
      email: paymentEntity?.notes?.student_email || paymentEntity?.email || 'test@example.com',
      domain: paymentEntity?.notes?.domain || 'Internship',
      plan_price: paymentEntity?.notes?.expected_paise
        ? String(Math.round(Number(paymentEntity.notes.expected_paise) / 100))
        : String(Math.round(Number(paymentEntity?.amount || 0) / 100)),
      referral_code: paymentEntity?.notes?.referral_code || null,
      razorpay_order_id: orderId,
      payment_completed: false,
      simulated_db: true
    };
  } else {
    if (orderId) {
      const { data } = await client
        .from('registrations')
        .select('*')
        .eq('razorpay_order_id', orderId)
        .maybeSingle();
      if (data) registration = data;
    }
    if (!registration && orderId) {
      const { data } = await client
        .from('registrations')
        .select('*')
        .eq('utr_number', `RZP_PENDING_${orderId}`)
        .maybeSingle();
      if (data) registration = data;
    }
    if (!registration && notesRegId) {
      const { data } = await client.from('registrations').select('*').eq('id', notesRegId).maybeSingle();
      if (data) registration = data;
    }
  }

  if (!registration) {
    return { ok: true, statusCode: 200, ignored: true, reason: 'registration_not_found' };
  }

  // Verify order ID matches stored registration order ID (prevent cross-order spoofing)
  const storedOrderId =
    registration.razorpay_order_id ||
    (String(registration.utr_number || '').startsWith('RZP_PENDING_')
      ? String(registration.utr_number).replace('RZP_PENDING_', '')
      : null);
  if (storedOrderId && orderId && storedOrderId !== orderId) {
    return { ok: false, statusCode: 400, code: 'ORDER_MISMATCH', error: 'Webhook order ID does not match registration.' };
  }

  if (event === 'payment.captured' || event === 'order.paid') {
    if (!paymentId || !orderId) {
      return { ok: false, statusCode: 400, code: 'MISSING_PAYMENT_IDENTIFIERS', error: 'Webhook missing payment ID or order ID.' };
    }

    // Verify captured status, currency, and expected amount in paise
    const expectedPaise = Math.round((Number(registration.plan_price) || 0) * 100);
    if (paymentEntity) {
      if (paymentEntity.status !== 'captured') {
        return {
          ok: false,
          statusCode: 400,
          code: 'PAYMENT_NOT_CAPTURED',
          error: `Webhook payment status is "${paymentEntity.status}", expected "captured".`
        };
      }
      if (String(paymentEntity.currency || '').toUpperCase() !== 'INR') {
        return { ok: false, statusCode: 400, code: 'CURRENCY_MISMATCH', error: 'Payment currency must be INR.' };
      }
      if (Number(paymentEntity.amount) !== expectedPaise) {
        return { ok: false, statusCode: 400, code: 'AMOUNT_MISMATCH', error: 'Webhook amount does not match expected registration fee.' };
      }
    }

    const finalized = await finalizeCapturedRegistration({
      registration,
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      paymentMethod: paymentEntity?.method || null,
      testMode: effectiveTestMode,
      client,
      triggerOutbox,
      outboxRunner,
      referralRecorder,
      commissionCreditor
    });

    return {
      ok: finalized.ok,
      statusCode: finalized.ok ? 200 : 500,
      event,
      alreadyProcessed: finalized.alreadyProcessed,
      simulatedDb: Boolean(finalized.simulatedDb),
      offerLetterDelivery: finalized.offerLetterDelivery || null
    };
  }

  if (event === 'payment.failed' && !registration.payment_completed) {
    if (!effectiveTestMode) {
      await safeRegistrationUpdate(
        registration.id,
        { payment_gateway: 'razorpay', payment_status: 'failed', utr_number: 'RZP_FAILED' },
        client
      );
    }
    return { ok: true, statusCode: 200, event, paymentStatus: 'failed', simulatedDb: Boolean(effectiveTestMode) };
  }

  return { ok: true, statusCode: 200, ignored: true, event };
}
