import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import {
  deriveCertificateId,
  deriveInternIdCandidates,
  createSignedVerificationToken,
  verifySignedVerificationToken,
  buildVerificationUrl,
  validateCertificateEligibility
} from '../api/_lib/certificateUtils.js';
import { generateCertificatePdf } from '../api/_lib/certificatePdfGenerator.js';

const TEST_SECRET = 'test-certificate-signing-secret-dakh-2026';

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

console.log('\n=== DAKH Internship Completion Certificate System Tests ===\n');

// 1. Dynamic Certificate ID derivation
await test('deriveCertificateId replaces only INT with CERT preserving year and serial', () => {
  assert.equal(deriveCertificateId('DES/INT/2026/0078'), 'DES/CERT/2026/0078');
  assert.equal(deriveCertificateId('DES/INT/2027/0001'), 'DES/CERT/2027/0001');
  assert.equal(deriveCertificateId('DAKH/INTERN/2026/1042'), 'DAKH/CERT/2026/1042');
  // Deterministic on repeated calls
  assert.equal(deriveCertificateId('DES/INT/2026/0078'), deriveCertificateId('DES/INT/2026/0078'));
});

await test('deriveInternIdCandidates supports both Intern ID and Certificate ID lookups', () => {
  const fromCert = deriveInternIdCandidates('DES/CERT/2026/0078');
  assert.ok(fromCert.includes('DES/INT/2026/0078'));
  assert.ok(fromCert.includes('DES/CERT/2026/0078'));

  const fromInt = deriveInternIdCandidates('DES/INT/2026/0078');
  assert.ok(fromInt.includes('DES/INT/2026/0078'));
  assert.ok(fromInt.includes('DES/CERT/2026/0078'));
});

// 2. HMAC Signed Verification Tokens
await test('Signed verification token round-trips and rejects tampered tokens', () => {
  const token = createSignedVerificationToken(
    { internId: 'DES/INT/2026/0078', registrationId: 'reg-uuid-123' },
    TEST_SECRET
  );
  const ok = verifySignedVerificationToken(token, TEST_SECRET);
  assert.equal(ok.valid, true);
  assert.equal(ok.internId, 'DES/INT/2026/0078');
  assert.equal(ok.registrationId, 'reg-uuid-123');

  // Tamper signature
  const tamperedSig = token.slice(0, -4) + 'AAAA';
  assert.equal(verifySignedVerificationToken(tamperedSig, TEST_SECRET).valid, false);

  // Wrong secret
  assert.equal(verifySignedVerificationToken(token, 'wrong-secret').valid, false);

  // Malformed token
  assert.equal(verifySignedVerificationToken('not-a-valid-token', TEST_SECRET).valid, false);
});

await test('buildVerificationUrl points to https://www.dakhedusolutions.in/verify?token=...', () => {
  const url = buildVerificationUrl({
    internId: 'DES/INT/2026/0078',
    registrationId: 'reg-uuid-123',
    secretOverride: TEST_SECRET
  });
  assert.ok(url.startsWith('https://www.dakhedusolutions.in/verify?token='));
  const parsed = new URL(url);
  const tok = parsed.searchParams.get('token');
  assert.equal(verifySignedVerificationToken(tok, TEST_SECRET).internId, 'DES/INT/2026/0078');
});

// 3. Eligibility & Approval Validation
await test('validateCertificateEligibility blocks unapproved and unissued records', () => {
  const pendingReg = { status: 'Pending', intern_number: 'DES/INT/2026/0078', cert_email_status: null };
  assert.equal(validateCertificateEligibility({ registration: pendingReg, mode: 'issue' }).eligible, false);
  assert.equal(validateCertificateEligibility({ registration: pendingReg, mode: 'verify' }).code, 'REGISTRATION_NOT_APPROVED');

  const approvedNotIssued = { status: 'Approved', intern_number: 'DES/INT/2026/0078', cert_email_status: null };
  assert.equal(validateCertificateEligibility({ registration: approvedNotIssued, mode: 'issue' }).eligible, true);
  assert.equal(validateCertificateEligibility({ registration: approvedNotIssued, mode: 'verify' }).eligible, false);
  assert.equal(validateCertificateEligibility({ registration: approvedNotIssued, mode: 'verify' }).code, 'CERTIFICATE_NOT_ISSUED');

  const approvedAndIssued = { status: 'Approved', intern_number: 'DES/INT/2026/0078', cert_email_status: 'sent' };
  const verified = validateCertificateEligibility({ registration: approvedAndIssued, mode: 'verify' });
  assert.equal(verified.eligible, true);
  assert.equal(verified.certificateId, 'DES/CERT/2026/0078');
});

// 4. Official 2-Page PDF Generation (Standard Case)
await test('generateCertificatePdf generates valid 2-page A4 PDF with QR and zero warnings for standard intern', async () => {
  const res = await generateCertificatePdf({
    fullName: 'Arjun Subramanian',
    internNumber: 'DES/INT/2026/0078',
    college: 'Panimalar Engineering College',
    domain: 'Full Stack Development',
    mode: 'Online',
    internshipDuration: '30 Days',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    projectTitle: 'E-Commerce Analytics Dashboard with CI/CD',
    issueDate: new Date('2026-12-03T06:00:00Z'),
    registrationId: 'test-reg-0078',
    secretOverride: TEST_SECRET
  });

  assert.equal(res.certificateId, 'DES/CERT/2026/0078');
  assert.equal(res.warnings.length, 0);
  assert.equal(res.layoutReport.page1.fits, true);
  assert.ok(res.verificationUrl.startsWith('https://www.dakhedusolutions.in/verify?token='));

  const doc = await PDFDocument.load(res.pdfBuffer);
  assert.equal(doc.getPageCount(), 2);

  // Save sample for visual verification
  fs.writeFileSync('public/templates/sample_certificate_standard.pdf', res.pdfBuffer);
});

// 5. Dynamic Text Fitting — Long Names, Long Domain, Long College, Long Project Title
await test('generateCertificatePdf dynamically wraps & scales long names, colleges, and project titles without truncation', async () => {
  const res = await generateCertificatePdf({
    fullName: 'Thiruvengadam Balasubramanian Narayanan Krishnamoorthy',
    internNumber: 'DES/INT/2026/0199',
    college: 'Sri Venkateswara College of Engineering and Technology (Autonomous), Sriperumbudur, Tamil Nadu',
    domain: 'Generative AI & Cloud-Native Full Stack Application Engineering',
    mode: 'Hybrid',
    internshipDuration: '45 Days',
    startDate: '2026-10-15',
    endDate: '2026-11-28',
    projectTitle: 'Real-Time AI-Powered Multi-Tenant Campus Placement & Internship Verification Platform',
    issueDate: new Date('2026-12-03T06:00:00Z'),
    registrationId: 'test-reg-0199',
    secretOverride: TEST_SECRET
  });

  assert.equal(res.certificateId, 'DES/CERT/2026/0199');
  assert.equal(res.warnings.length, 0);
  assert.equal(res.layoutReport.page1.fits, true);
  assert.ok(res.layoutReport.page1.lineCount >= 4, 'Expected multi-line dynamic wrap on Page 1');
  assert.equal(res.layoutReport.page2.college.fits, true);
  assert.ok(res.layoutReport.page2.college.lineCount >= 2, 'Expected multi-line wrap for long college name');
  assert.equal(res.layoutReport.page2.projectTitle.fits, true);
  assert.ok(res.layoutReport.page2.projectTitle.lineCount >= 2, 'Expected multi-line wrap for long project title');

  fs.writeFileSync('public/templates/sample_certificate_long_text.pdf', res.pdfBuffer);
});

// 6. Extreme overflow produces a validation warning (never silently truncates)
await test('generateCertificatePdf emits validation warning when extreme text cannot fit in available space', async () => {
  const res = await generateCertificatePdf({
    fullName: 'A'.repeat(40) + ' ' + 'B'.repeat(40) + ' ' + 'C'.repeat(40),
    internNumber: 'DES/INT/2026/0999',
    college: 'Extremely Long University Name '.repeat(12),
    domain: 'Web Development',
    mode: 'Online',
    internshipDuration: '30 Days',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    projectTitle: 'Very Long Project Description '.repeat(14),
    issueDate: new Date('2026-12-03T06:00:00Z'),
    secretOverride: TEST_SECRET
  });

  assert.ok(res.warnings.length > 0, 'Expected overflow validation warning for extreme content');
});

console.log(`\nResult: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
