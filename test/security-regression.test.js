import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  escapeHtml,
  sanitizeActionUrl,
  checkRateLimit,
  evaluateCouponOnServer,
  constantTimeEqual
} from '../api/_lib/securityUtils.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    console.error(`        ${err.message}`);
    failed++;
  }
}

console.log('\n=== DAKH Security Regression Test Suite ===\n');

// 1. HTML Escaping & URL Sanitization (Custom Email XSS Prevention)
await test('escapeHtml neutralizes script tags, quotes, and HTML entities', () => {
  const malicious = '<script>alert("xss")</script><img src=x onerror=alert(1)>';
  const escaped = escapeHtml(malicious);
  assert.ok(!escaped.includes('<script>'));
  assert.ok(!escaped.includes('<img'));
  assert.ok(escaped.includes('&lt;script&gt;'));
  assert.ok(escaped.includes('&quot;'));
});

await test('sanitizeActionUrl allows https/http and blocks javascript:/data:/vbscript:', () => {
  assert.equal(sanitizeActionUrl('https://dakhedusolutions.in/internship'), 'https://dakhedusolutions.in/internship');
  assert.equal(sanitizeActionUrl('http://localhost:3000/test'), 'http://localhost:3000/test');
  assert.equal(sanitizeActionUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeActionUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeActionUrl('vbscript:msgbox(1)'), null);
  assert.equal(sanitizeActionUrl('not a url'), null);
});

// 2. Rate Limiter Protection
await test('checkRateLimit blocks requests exceeding threshold within window', () => {
  const key = `test-rl-${Date.now()}`;
  for (let i = 0; i < 3; i++) {
    assert.equal(checkRateLimit(key, 3, 10_000).allowed, true);
  }
  const blocked = checkRateLimit(key, 3, 10_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);
});

// 3. Server-Side Pricing & Coupon Enforcement (Never Trust Client Price)
await test('evaluateCouponOnServer rejects expired, over-limit, and domain-mismatched coupons', () => {
  const coupons = [
    {
      code: 'EXPIRED100',
      discountType: 'flat',
      discountValue: 100,
      domain: 'All',
      validUntil: '2026-12-01',
      active: true
    },
    {
      code: 'LIMITED5',
      discountType: 'flat',
      discountValue: 200,
      domain: 'All',
      maxUses: 5,
      active: true
    },
    {
      code: 'AWSWIN',
      discountType: 'percent',
      discountValue: 100,
      domain: 'AWS Cloud Foundations',
      sendCredentials: false,
      active: true
    },
    {
      code: 'PROJFREE',
      discountType: 'percent',
      discountValue: 100,
      domain: 'Project Based',
      sendCredentials: false,
      active: true
    }
  ];

  const expRes = evaluateCouponOnServer({
    basePrice: 399,
    couponCode: 'EXPIRED100',
    coupons,
    todayYmd: '2026-12-09'
  });
  assert.equal(expRes.valid, false);
  assert.ok(expRes.error.includes('expired'));

  const limitRes = evaluateCouponOnServer({
    basePrice: 399,
    couponCode: 'LIMITED5',
    coupons,
    usedCount: 5,
    todayYmd: '2026-12-09'
  });
  assert.equal(limitRes.valid, false);
  assert.ok(limitRes.error.includes('usage limit'));

  const domainLock = evaluateCouponOnServer({
    basePrice: 399,
    couponCode: 'AWSWIN',
    coupons,
    selectedDomain: 'Web Development',
    todayYmd: '2026-12-09'
  });
  assert.equal(domainLock.valid, true);
  assert.equal(domainLock.lockedDomain, 'AWS Cloud Foundations');

  const validEventWinner = evaluateCouponOnServer({
    basePrice: 399,
    couponCode: 'PROJFREE',
    coupons,
    selectedDomain: 'Full Stack Development',
    todayYmd: '2026-12-09'
  });
  assert.equal(validEventWinner.valid, true);
  assert.equal(validEventWinner.finalPrice, 0);
  assert.equal(validEventWinner.lockedDomain, 'Project Based');
  assert.equal(validEventWinner.sendCredentials, false);
});

// 4. Static Security Source Code Regression Guards
await test('StudentLogin.jsx does not perform direct anonymous DB password queries', () => {
  const src = fs.readFileSync('src/pages/StudentLogin.jsx', 'utf8');
  assert.ok(!src.includes(".eq('password'"), 'StudentLogin.jsx must never query students.password directly');
  assert.ok(src.includes("action: 'student_login'"), 'StudentLogin.jsx must use server-side student_login action');
});

await test('download-offer-letter.js enforces Admin OR Registration Owner IDOR check', () => {
  const src = fs.readFileSync('api/download-offer-letter.js', 'utf8');
  assert.ok(src.includes('!userIsAdmin && !isOwner'), 'download-offer-letter.js must block non-owner non-admin users');
});

await test('registration-ack.js does not auto-authorize unauthenticated requests', () => {
  const src = fs.readFileSync('api/registration-ack.js', 'utf8');
  assert.ok(!src.includes('if (!isAuthorized && reg)'), 'Open authorization bypass must stay removed');
  assert.ok(src.includes('if (!isAuthorized)'), 'Must reject unauthorized requests with 401');
});

await test('recruitment-search.js enforces Admin/Team RBAC instead of plain session check', () => {
  const src = fs.readFileSync('api/recruitment-search.js', 'utf8');
  assert.ok(src.includes('verifyAdminOrTeam('), 'recruitment-search.js must enforce team/admin role');
});

await test('constantTimeEqual performs strict equality checks', () => {
  assert.equal(constantTimeEqual('Secret@123', 'Secret@123'), true);
  assert.equal(constantTimeEqual('Secret@123', 'Secret@124'), false);
  assert.equal(constantTimeEqual('short', 'longer-string'), false);
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
