import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  getRazorpayConfig,
  assertTestModeDbIsolation,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
  createRazorpayOrderForRegistration,
  verifyAndCaptureRazorpayPayment,
  updateRazorpayPaymentStatus,
  handleRazorpayWebhook
} from '../api/_lib/razorpayService.js';

const ROOT = process.cwd();

const TEST_ENV = {
  RAZORPAY_KEY_ID: 'rzp_test_dummyKey123456',
  RAZORPAY_KEY_SECRET: 'dummy_test_secret_never_real_999',
  RAZORPAY_WEBHOOK_SECRET: 'dummy_webhook_secret_never_real_777'
};

function makeFakeSupabase({ initialRegistrations = [], rpcHandler = null } = {}) {
  const registrations = initialRegistrations.map((r) => ({ ...r }));
  const outbox = [];
  const rpcCalls = [];
  let dbWriteCount = 0;

  const api = {
    registrations,
    outbox,
    rpcCalls,
    get dbWriteCount() { return dbWriteCount; },
    async rpc(name, params) {
      dbWriteCount++;
      rpcCalls.push({ name, params });
      if (rpcHandler) return rpcHandler(name, params);
      return { data: { already_approved: false }, error: null };
    },
    from(table) {
      if (table === 'registrations') {
        return {
          select() {
            const filters = [];
            const chain = {
              eq(col, val) {
                filters.push((row) => row[col] === val);
                return chain;
              },
              ilike(col, val) {
                filters.push((row) => String(row[col] || '').toLowerCase() === String(val || '').toLowerCase());
                return chain;
              },
              order() {
                return chain;
              },
              limit() {
                return chain;
              },
              async maybeSingle() {
                const match = registrations.find((row) => filters.every((fn) => fn(row))) || null;
                return { data: match ? { ...match } : null, error: null };
              },
              then(resolve) {
                const matches = registrations.filter((row) => filters.every((fn) => fn(row)));
                resolve({ data: matches.map((r) => ({ ...r })), error: null });
              }
            };
            return chain;
          },
          insert(rows) {
            dbWriteCount++;
            const row = { ...rows[0] };
            registrations.push(row);
            return {
              select() {
                return {
                  async single() {
                    return { data: { ...row }, error: null };
                  }
                };
              }
            };
          },
          update(patch) {
            dbWriteCount++;
            return {
              eq(col, val) {
                const idx = registrations.findIndex((r) => r[col] === val);
                if (idx >= 0) {
                  registrations[idx] = { ...registrations[idx], ...patch };
                }
                return {
                  select() {
                    return {
                      async single() {
                        return { data: idx >= 0 ? { ...registrations[idx] } : null, error: null };
                      }
                    };
                  }
                };
              }
            };
          }
        };
      }

      if (table === 'email_outbox') {
        return {
          upsert(row) {
            const exists = outbox.find(
              (o) => o.registration_id === row.registration_id && o.event_type === row.event_type
            );
            let inserted = null;
            if (!exists) {
              inserted = { id: `job-${outbox.length + 1}`, ...row };
              outbox.push(inserted);
            }
            return {
              select() {
                return {
                  async maybeSingle() {
                    return { data: inserted ? { id: inserted.id } : null, error: null };
                  }
                };
              }
            };
          }
        };
      }

      throw new Error(`Unexpected table in fake supabase: ${table}`);
    }
  };
  return api;
}

test('getRazorpayConfig supports Live Mode (rzp_live_*) and Test Mode (rzp_test_*), rejects missing or invalid keys', () => {
  const missing = getRazorpayConfig({});
  assert.equal(missing.ok, false);
  assert.equal(missing.statusCode, 503);
  assert.equal(missing.code, 'RAZORPAY_NOT_CONFIGURED');

  const invalid = getRazorpayConfig({
    RAZORPAY_KEY_ID: 'invalid_prefix_123',
    RAZORPAY_KEY_SECRET: 'secret_blocked'
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.code, 'INVALID_KEY_PREFIX');

  const live = getRazorpayConfig({
    RAZORPAY_KEY_ID: 'rzp_live_dummyLiveKey123',
    RAZORPAY_KEY_SECRET: 'dummy_live_secret_unit_test_only'
  });
  assert.equal(live.ok, true);
  assert.equal(live.mode, 'live');
  assert.equal(live.testMode, false);

  const ok = getRazorpayConfig(TEST_ENV);
  assert.equal(ok.ok, true);
  assert.equal(ok.mode, 'test');
  assert.equal(ok.testMode, true);
  assert.equal(ok.keyId, TEST_ENV.RAZORPAY_KEY_ID);

  // Production accepts ONLY Live Mode (rzp_live_*) credentials
  const testOnProd = getRazorpayConfig({ ...TEST_ENV, VERCEL_ENV: 'production' });
  assert.equal(testOnProd.ok, false);
  assert.equal(testOnProd.statusCode, 403);
  assert.equal(testOnProd.code, 'TEST_MODE_DISABLED_IN_PRODUCTION');
});

test('HMAC-SHA256 signature verification validates authentic signatures and rejects tampering', () => {
  const orderId = 'order_Test123456';
  const paymentId = 'pay_Test987654';
  const validSig = crypto
    .createHmac('sha256', TEST_ENV.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  assert.equal(
    verifyRazorpaySignature({
      orderId,
      paymentId,
      signature: validSig,
      secret: TEST_ENV.RAZORPAY_KEY_SECRET
    }),
    true
  );

  assert.equal(
    verifyRazorpaySignature({
      orderId,
      paymentId: 'pay_Tampered000',
      signature: validSig,
      secret: TEST_ENV.RAZORPAY_KEY_SECRET
    }),
    false
  );

  const rawBody = JSON.stringify({ event: 'payment.captured', payload: {} });
  const webhookSig = crypto
    .createHmac('sha256', TEST_ENV.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');

  assert.equal(
    verifyRazorpayWebhookSignature({
      rawBody,
      signatureHeader: webhookSig,
      webhookSecret: TEST_ENV.RAZORPAY_WEBHOOK_SECRET
    }),
    true
  );
  assert.equal(
    verifyRazorpayWebhookSignature({
      rawBody,
      signatureHeader: 'bad_signature_hex',
      webhookSecret: TEST_ENV.RAZORPAY_WEBHOOK_SECRET
    }),
    false
  );
});

test('createRazorpayOrderForRegistration computes backend amount, creates order, never leaks secret, and blocks duplicates', async () => {
  const fakeDb = makeFakeSupabase();
  let capturedRazorpayReq = null;

  const fakeFetch = async (url, init) => {
    capturedRazorpayReq = { url, body: JSON.parse(init.body) };
    return {
      ok: true,
      json: async () => ({
        id: 'order_RzpTest001',
        amount: capturedRazorpayReq.body.amount,
        currency: 'INR',
        status: 'created'
      })
    };
  };

  const res = await createRazorpayOrderForRegistration(
    {
      fullName: 'Test Intern',
      email: 'test.intern@example.com',
      phone: '9876543210',
      college: 'DAKH Engineering College',
      department: 'CSE',
      yearOfStudy: '3rd Year',
      domain: 'Web Development',
      mode: 'Online',
      planName: 'Internship Program',
      couponCode: 'SANTA349',
      internshipDuration: '1 Month'
    },
    {
      client: fakeDb,
      fetchImpl: fakeFetch,
      env: TEST_ENV
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.testMode, true);
  assert.equal(res.simulatedDb, true);
  assert.equal(String(res.registrationId).startsWith('sim_'), true);
  assert.equal(fakeDb.dbWriteCount, 0); // ZERO writes to shared production Supabase DB in Test Mode!
  assert.equal(res.keyId, TEST_ENV.RAZORPAY_KEY_ID);
  assert.equal(res.orderId, 'order_RzpTest001');
  assert.equal(res.serverPrice, 349);
  assert.equal(res.amountPaise, 34900);
  assert.equal(capturedRazorpayReq.body.amount, 34900);
  assert.equal(JSON.stringify(res).includes(TEST_ENV.RAZORPAY_KEY_SECRET), false);

  // Add an existing paid registration in DB and verify duplicate attempt is rejected with 409
  fakeDb.registrations.push({
    id: 'existing-paid-1',
    email: 'test.intern@example.com',
    domain: 'Web Development',
    payment_completed: true
  });
  const dup = await createRazorpayOrderForRegistration(
    {
      fullName: 'Test Intern',
      email: 'test.intern@example.com',
      domain: 'Web Development',
      mode: 'Online',
      planName: 'Internship Program',
      internshipDuration: '1 Month'
    },
    { client: fakeDb, fetchImpl: fakeFetch, env: { ...TEST_ENV, VERCEL_ENV: 'preview' } }
  );
  assert.equal(dup.ok, false);
  assert.equal(dup.statusCode, 409);
  assert.equal(dup.code, 'DUPLICATE_PAID_REGISTRATION');
  assert.equal(fakeDb.dbWriteCount, 0);
});

test('verifyAndCaptureRazorpayPayment verifies signature, auto-captures authorized payment, and is idempotent', async () => {
  const regId = 'reg-uuid-100';
  const orderId = 'order_RzpTest100';
  const paymentId = 'pay_RzpTest100';
  const fakeDb = makeFakeSupabase({
    initialRegistrations: [
      {
        id: regId,
        full_name: 'Student One',
        email: 'student1@example.com',
        phone: '9999999999',
        domain: 'Full Stack Development',
        plan_name: 'Internship Program',
        plan_price: '399',
        utr_number: `RZP_PENDING_${orderId}`,
        payment_completed: false,
        razorpay_order_id: orderId
      }
    ]
  });

  let captureCalled = false;
  const fakeFetch = async (url, init) => {
    if (url.endsWith(`/payments/${paymentId}`) && init.method === 'GET') {
      return {
        ok: true,
        json: async () => ({
          id: paymentId,
          order_id: orderId,
          amount: 39900,
          currency: 'INR',
          status: 'authorized',
          method: 'upi'
        })
      };
    }
    if (url.endsWith(`/payments/${paymentId}/capture`) && init.method === 'POST') {
      captureCalled = true;
      return {
        ok: true,
        json: async () => ({
          id: paymentId,
          order_id: orderId,
          amount: 39900,
          currency: 'INR',
          status: 'captured',
          method: 'upi'
        })
      };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  // Reject bad signature
  const bad = await verifyAndCaptureRazorpayPayment(
    {
      registrationId: regId,
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: 'invalid_sig'
    },
    { client: fakeDb, fetchImpl: fakeFetch, env: TEST_ENV, triggerOutbox: false }
  );
  assert.equal(bad.ok, false);
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.code, 'INVALID_SIGNATURE');

  // Valid signature -> captures & marks paid
  const sig = crypto
    .createHmac('sha256', TEST_ENV.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const ok1 = await verifyAndCaptureRazorpayPayment(
    {
      registrationId: regId,
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: sig
    },
    { client: fakeDb, fetchImpl: fakeFetch, env: TEST_ENV, triggerOutbox: false }
  );
  assert.equal(ok1.ok, true);
  assert.equal(captureCalled, true);
  assert.equal(ok1.alreadyProcessed, false);
  assert.equal(ok1.registration.payment_completed, true);
  assert.equal(ok1.registration.utr_number, paymentId);
  assert.equal(ok1.registration.payment_status, 'captured');
  assert.equal(ok1.registration.approval_email_status, 'simulated_test');
  assert.equal(ok1.offerLetterDelivery.simulated, true);
  assert.equal(ok1.offerLetterDelivery.dbWriteSkipped, true);
  assert.equal(ok1.offerLetterDelivery.realEmailSent, false);
  assert.equal(ok1.offerLetterDelivery.realCommissionCredited, false);
  assert.equal(fakeDb.dbWriteCount, 0); // ZERO DB writes in Test Mode!
  assert.equal(fakeDb.outbox.length, 0); // Test mode NEVER sends real emails!

  // Second call is idempotent -> no duplicate email or capture
  const ok2 = await verifyAndCaptureRazorpayPayment(
    {
      registrationId: regId,
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: sig
    },
    { client: fakeDb, fetchImpl: fakeFetch, env: TEST_ENV, triggerOutbox: false }
  );
  assert.equal(ok2.ok, true);
  assert.equal(ok2.alreadyProcessed, true);
  assert.equal(fakeDb.outbox.length, 0);
});

test('updateRazorpayPaymentStatus marks cancelled/failed on unpaid records but protects paid records', async () => {
  const fakeDb = makeFakeSupabase({
    initialRegistrations: [
      { id: 'reg-unpaid', payment_completed: false, utr_number: 'RZP_PENDING_order_1' },
      { id: 'reg-paid', payment_completed: true, utr_number: 'pay_Paid123' }
    ]
  });

  const cancelled = await updateRazorpayPaymentStatus(
    { registrationId: 'reg-unpaid', status: 'cancelled', reason: 'User dismissed modal' },
    { client: fakeDb }
  );
  assert.equal(cancelled.ok, true);
  assert.equal(fakeDb.registrations[0].payment_status, 'cancelled');
  assert.equal(fakeDb.registrations[0].utr_number, 'RZP_CANCELLED');

  const ignored = await updateRazorpayPaymentStatus(
    { registrationId: 'reg-paid', status: 'failed', reason: 'Late failure event' },
    { client: fakeDb }
  );
  assert.equal(ignored.ok, true);
  assert.equal(ignored.ignored, true);
  assert.equal(fakeDb.registrations[1].payment_completed, true);
  assert.equal(fakeDb.registrations[1].utr_number, 'pay_Paid123');
});

test('handleRazorpayWebhook verifies signature, amount, currency, status, and simulates offer letter in Test Mode', async () => {
  // Block Test Mode payments on Production DB
  const prodBlock = assertTestModeDbIsolation({ testMode: true }, { VERCEL_ENV: 'production' });
  assert.equal(prodBlock.ok, false);
  assert.equal(prodBlock.statusCode, 403);
  assert.equal(prodBlock.code, 'TEST_MODE_PRODUCTION_DB_BLOCKED');

  const fakeDb = makeFakeSupabase({
    initialRegistrations: [
      {
        id: 'reg-wh-1',
        full_name: 'Webhook Student',
        email: 'wh@example.com',
        domain: 'Generative AI',
        plan_name: 'Internship Program',
        plan_price: '399',
        referral_code: 'DAKH-PARTNER-1',
        utr_number: 'RZP_PENDING_order_wh1',
        razorpay_order_id: 'order_wh1',
        payment_completed: false
      }
    ]
  });

  const payload = {
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_wh1',
          order_id: 'order_wh1',
          status: 'captured',
          currency: 'INR',
          amount: 39900,
          method: 'card',
          notes: { registration_id: 'reg-wh-1' }
        }
      }
    }
  };
  const rawBody = JSON.stringify(payload);
  const validSig = crypto
    .createHmac('sha256', TEST_ENV.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');

  // Invalid signature -> 401
  const bad = await handleRazorpayWebhook(
    { rawBody, body: payload, signatureHeader: 'invalid_sig' },
    { client: fakeDb, env: TEST_ENV, triggerOutbox: false }
  );
  assert.equal(bad.ok, false);
  assert.equal(bad.statusCode, 401);

  // Tampered amount -> 400 AMOUNT_MISMATCH
  const tamperedPayload = {
    ...payload,
    payload: { payment: { entity: { ...payload.payload.payment.entity, amount: 100 } } }
  };
  const tamperedRaw = JSON.stringify(tamperedPayload);
  const tamperedSig = crypto
    .createHmac('sha256', TEST_ENV.RAZORPAY_WEBHOOK_SECRET)
    .update(tamperedRaw)
    .digest('hex');
  const amtBad = await handleRazorpayWebhook(
    { rawBody: tamperedRaw, body: tamperedPayload, signatureHeader: tamperedSig },
    { client: fakeDb, env: TEST_ENV, triggerOutbox: false }
  );
  assert.equal(amtBad.ok, false);
  assert.equal(amtBad.code, 'AMOUNT_MISMATCH');

  // Valid Test Mode webhook -> updates payment, simulates offer letter, sends 0 real emails/commissions
  let realCommissionCalls = 0;
  let realOutboxCalls = 0;
  const ok = await handleRazorpayWebhook(
    { rawBody, body: payload, signatureHeader: validSig },
    {
      client: fakeDb,
      env: TEST_ENV,
      outboxRunner: async () => { realOutboxCalls++; return { succeeded: 1, failed: 0 }; },
      commissionCreditor: async () => { realCommissionCalls++; }
    }
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.simulatedDb, true);
  assert.equal(ok.offerLetterDelivery.simulated, true);
  assert.equal(ok.offerLetterDelivery.dbWriteSkipped, true);
  assert.equal(fakeDb.dbWriteCount, 0); // ZERO DB writes on Vercel Preview / Test Mode!
  assert.equal(realCommissionCalls, 0);
  assert.equal(realOutboxCalls, 0);
});

test('Automated live offer letter delivery pipeline approves once, prevents duplicates, and safely marks failed delivery for retry', async () => {
  const fakeDb = makeFakeSupabase({
    initialRegistrations: [
      {
        id: 'reg-auto-1',
        full_name: 'Auto Student',
        email: 'auto@example.com',
        domain: 'Web Development',
        plan_name: 'Internship Program',
        plan_price: '399',
        referral_code: 'DAKH-REF-99',
        utr_number: 'RZP_PENDING_order_auto1',
        razorpay_order_id: 'order_auto1',
        payment_completed: false
      }
    ]
  });

  const payload = {
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_auto1',
          order_id: 'order_auto1',
          status: 'captured',
          currency: 'INR',
          amount: 39900,
          method: 'upi',
          notes: { registration_id: 'reg-auto-1' }
        }
      }
    }
  };
  const rawBody = JSON.stringify(payload);
  const validSig = crypto
    .createHmac('sha256', TEST_ENV.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');

  let refCalls = 0;
  let commCalls = 0;
  let outboxCalls = 0;

  const LIVE_UNIT_ENV = {
    RAZORPAY_KEY_ID: 'rzp_live_dummyUnitKey123',
    RAZORPAY_KEY_SECRET: 'dummy_live_secret_unit_only',
    RAZORPAY_WEBHOOK_SECRET: 'dummy_live_webhook_unit_only',
    VERCEL_ENV: 'production'
  };

  // Live Mode order creation inserts pending registration and never exposes secret
  const liveDb = makeFakeSupabase();
  const liveOrderRes = await createRazorpayOrderForRegistration(
    {
      fullName: 'Live Unit Student',
      email: 'live.unit@example.com',
      phone: '9876543210',
      domain: 'Web Development',
      mode: 'Online',
      planName: 'Internship Program',
      couponCode: 'SANTA349',
      internshipDuration: '1 Month'
    },
    {
      client: liveDb,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ id: 'order_LiveUnit001', amount: 34900, currency: 'INR', status: 'created' })
      }),
      env: LIVE_UNIT_ENV
    }
  );
  assert.equal(liveOrderRes.ok, true);
  assert.equal(liveOrderRes.testMode, false);
  assert.equal(liveOrderRes.simulatedDb, false);
  assert.equal(liveOrderRes.serverPrice, 349);
  assert.equal(liveDb.registrations.length, 1);
  assert.equal(liveDb.registrations[0].status, 'Pending');
  assert.equal(liveDb.registrations[0].payment_completed, false);
  assert.equal(JSON.stringify(liveOrderRes).includes(LIVE_UNIT_ENV.RAZORPAY_KEY_SECRET), false);

  // Failed/cancelled payment NEVER activates account, NEVER calls approval RPC, NEVER credits commissions
  const liveFail = await updateRazorpayPaymentStatus(
    { registrationId: liveOrderRes.registrationId, status: 'failed', reason: 'Bank declined' },
    { client: liveDb, env: LIVE_UNIT_ENV }
  );
  assert.equal(liveFail.ok, true);
  assert.equal(liveDb.registrations[0].payment_completed, false);
  assert.equal(liveDb.registrations[0].status, 'Pending');
  assert.equal(liveDb.rpcCalls.length, 0);

  // 1. First webhook triggers approval RPC + commission + offer letter dispatch
  const res1 = await handleRazorpayWebhook(
    { rawBody, body: payload, signatureHeader: validSig },
    {
      client: fakeDb,
      env: TEST_ENV,
      forceLiveForUnitTest: true,
      referralRecorder: async () => { refCalls++; return { ok: true }; },
      commissionCreditor: async () => { commCalls++; },
      outboxRunner: async () => {
        outboxCalls++;
        fakeDb.registrations[0].approval_email_status = 'sent';
        return { succeeded: 1, failed: 0 };
      }
    }
  );

  assert.equal(res1.ok, true);
  assert.equal(res1.offerLetterDelivery.status, 'sent');
  assert.equal(fakeDb.rpcCalls.length, 1);
  assert.equal(fakeDb.rpcCalls[0].name, 'approve_registration_and_enqueue_email');
  assert.equal(refCalls, 1);
  assert.equal(commCalls, 1);
  assert.equal(outboxCalls, 1);

  // 2. Duplicate webhook is 100% idempotent (0 duplicate offer letters, emails, or commissions)
  const res2 = await handleRazorpayWebhook(
    { rawBody, body: payload, signatureHeader: validSig },
    {
      client: fakeDb,
      env: TEST_ENV,
      forceLiveForUnitTest: true,
      referralRecorder: async () => { refCalls++; return { ok: true }; },
      commissionCreditor: async () => { commCalls++; },
      outboxRunner: async () => { outboxCalls++; return { succeeded: 1, failed: 0 }; }
    }
  );
  assert.equal(res2.ok, true);
  assert.equal(res2.alreadyProcessed, true);
  assert.equal(fakeDb.rpcCalls.length, 1);
  assert.equal(refCalls, 1);
  assert.equal(commCalls, 1);
  assert.equal(outboxCalls, 1);

  // 3. Failed offer letter dispatch safely marks approval_email_status = 'failed' for retry without losing payment capture
  fakeDb.registrations[0].approval_email_status = null;
  fakeDb.registrations[0].payment_completed = false;
  const resFail = await handleRazorpayWebhook(
    { rawBody, body: payload, signatureHeader: validSig },
    {
      client: fakeDb,
      env: TEST_ENV,
      forceLiveForUnitTest: true,
      referralRecorder: async () => ({ ok: true }),
      commissionCreditor: async () => {},
      outboxRunner: async () => { throw new Error('SMTP temporary timeout'); }
    }
  );
  assert.equal(resFail.ok, true);
  assert.equal(fakeDb.registrations[0].payment_completed, true);
  assert.equal(fakeDb.registrations[0].approval_email_status, 'failed');
  assert.equal(resFail.offerLetterDelivery.status, 'failed');
});

test('Stateless cold-lambda verification works across separate serverless requests without shared memory', async () => {
  const coldRegId = 'sim_cold-lambda-uuid-999';
  const coldOrderId = 'order_ColdLambda999';
  const coldPayId = 'pay_ColdLambda999';
  const fakeDb = makeFakeSupabase(); // Completely empty DB; coldRegId is NOT in memory!

  let orderApiFetched = false;
  const fakeFetch = async (url) => {
    if (url.endsWith(`/payments/${coldPayId}`)) {
      return {
        ok: true,
        json: async () => ({
          id: coldPayId,
          order_id: coldOrderId,
          amount: 34900,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
          notes: {} // Simulates Razorpay payment without copied notes
        })
      };
    }
    if (url.endsWith(`/orders/${coldOrderId}`)) {
      orderApiFetched = true;
      return {
        ok: true,
        json: async () => ({
          id: coldOrderId,
          amount: 34900,
          currency: 'INR',
          notes: {
            registration_id: coldRegId,
            student_email: 'cold@example.com',
            domain: 'Web Development',
            coupon: 'SANTA349',
            referral_code: 'DAKH-COLD-REF',
            expected_paise: '34900'
          }
        })
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const sig = crypto
    .createHmac('sha256', TEST_ENV.RAZORPAY_KEY_SECRET)
    .update(`${coldOrderId}|${coldPayId}`)
    .digest('hex');

  const res = await verifyAndCaptureRazorpayPayment(
    {
      registrationId: coldRegId,
      razorpayOrderId: coldOrderId,
      razorpayPaymentId: coldPayId,
      razorpaySignature: sig
    },
    { client: fakeDb, fetchImpl: fakeFetch, env: { ...TEST_ENV, VERCEL_ENV: 'preview' } }
  );

  assert.equal(res.ok, true);
  assert.equal(orderApiFetched, true);
  assert.equal(res.offerLetterDelivery.simulated, true);
  assert.equal(res.offerLetterDelivery.dbWriteSkipped, true);
  assert.equal(res.registration.referral_code, 'DAKH-COLD-REF');
  assert.equal(fakeDb.dbWriteCount, 0);
});

test('Security & Architecture invariants: 12 Vercel API functions and zero Razorpay secrets in frontend src/', () => {
  const apiFiles = fs
    .readdirSync(path.join(ROOT, 'api'))
    .filter((f) => f.endsWith('.js'));
  assert.equal(apiFiles.length, 12, `Expected exactly 12 Vercel API functions, found ${apiFiles.length}`);

  const srcFiles = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) srcFiles.push(full);
    }
  }
  walk(path.join(ROOT, 'src'));

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(content.includes('RAZORPAY_KEY_SECRET'), false, `Secret reference found in ${file}`);
    assert.equal(content.includes('RAZORPAY_WEBHOOK_SECRET'), false, `Webhook secret found in ${file}`);
    assert.equal(/rzp_live_/.test(content), false, `Live key found in ${file}`);
  }
});
