import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import {
  CERTIFICATE_TYPES,
  getCertificationLabel,
  deriveCertificateId,
  deriveInternIdCandidates,
  createSignedVerificationToken,
  verifySignedVerificationToken,
  buildVerificationUrl,
  validateCertificateEligibility,
  evaluateDualCertificateEligibility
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

// 7. Template B (Training Participation Certificate) PDF Generation & Dynamic Text Fitting
await test('generateCertificatePdf generates valid 2-page Template B Training Participation PDF with QR and zero negative remarks', async () => {
  const res = await generateCertificatePdf({
    certificateType: CERTIFICATE_TYPES.PARTICIPATION,
    fullName: 'Meenakshi Sundaram Natarajan',
    internNumber: 'DES/INT/2026/0215',
    college: 'Sri Sairam Engineering College (Autonomous), Chennai',
    domain: 'AWS Cloud Foundations',
    mode: 'Online',
    internshipDuration: '30 Days',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    issueDate: new Date('2026-12-06T06:00:00Z'),
    registrationId: 'test-reg-0215',
    secretOverride: TEST_SECRET
  });

  assert.equal(res.certificateType, 'participation');
  assert.equal(res.certificationLabel, 'Internship Participation – Training Verified');
  assert.equal(res.certificateId, 'DES/CERT/2026/0215');
  assert.equal(res.warnings.length, 0);
  assert.equal(res.layoutReport.page1.fits, true);

  const tok = new URL(res.verificationUrl).searchParams.get('token');
  const verifiedTok = verifySignedVerificationToken(tok, TEST_SECRET);
  assert.equal(verifiedTok.valid, true);
  assert.equal(verifiedTok.certificateType, 'participation');

  const doc = await PDFDocument.load(res.pdfBuffer);
  assert.equal(doc.getPageCount(), 2);

  fs.writeFileSync('public/templates/sample_training_participation_certificate.pdf', res.pdfBuffer);
});

// 8. Backend Eligibility Enforcement (End Date Guard, Project Approval, Training Verification, Auto-Recommend & Upgrade)
await test('evaluateDualCertificateEligibility blocks generation before internship end date', () => {
  const reg = { status: 'Approved', intern_number: 'DES/INT/2026/0301', end_date: '2026-12-20' };
  const student = { id: 's1', status: 'Active', progress_percentage: 80 };
  const beforeEnd = evaluateDualCertificateEligibility({
    registration: reg,
    student,
    requestedType: CERTIFICATE_TYPES.PARTICIPATION,
    trainingVerified: true,
    referenceDate: new Date('2026-12-06T06:00:00Z')
  });
  assert.equal(beforeEnd.eligible, false);
  assert.equal(beforeEnd.code, 'INTERNSHIP_NOT_ENDED');
});

await test('evaluateDualCertificateEligibility enforces project approval, training verification, recommendations & upgrade flow', () => {
  const reg = { status: 'Approved', intern_number: 'DES/INT/2026/0302', end_date: '2026-11-30', cert_email_status: null };
  const student = { id: 's2', status: 'Active', progress_percentage: 60 };
  const refDate = new Date('2026-12-06T06:00:00Z');

  // Auto-recommends participation when training participated & no approved project
  const rec = evaluateDualCertificateEligibility({
    registration: reg,
    student,
    completedModulesCount: 2,
    referenceDate: refDate
  });
  assert.equal(rec.recommendedType, 'participation');

  // Blocks Completion if project is NOT approved
  const blockComp = evaluateDualCertificateEligibility({
    registration: reg,
    student,
    requestedType: CERTIFICATE_TYPES.COMPLETION,
    projectApproved: false,
    projectTitle: 'Some Project',
    referenceDate: refDate
  });
  assert.equal(blockComp.eligible, false);
  assert.equal(blockComp.code, 'PROJECT_NOT_APPROVED');

  // Blocks Participation if training NOT verified (no LMS progress & checkbox false)
  const blockPart = evaluateDualCertificateEligibility({
    registration: reg,
    student: { id: 's3', status: 'Active', progress_percentage: 0 },
    completedModulesCount: 0,
    requestedType: CERTIFICATE_TYPES.PARTICIPATION,
    trainingVerified: false,
    referenceDate: refDate
  });
  assert.equal(blockPart.eligible, false);
  assert.equal(blockPart.code, 'TRAINING_NOT_VERIFIED');

  // Allows Upgrade from Participation -> Completion once project is approved
  const upgradeCheck = evaluateDualCertificateEligibility({
    registration: { ...reg, cert_email_status: 'sent' },
    student,
    existingCertOutbox: { status: 'sent', payload: { certificateType: 'participation', trainingVerified: true } },
    requestedType: CERTIFICATE_TYPES.COMPLETION,
    projectApproved: true,
    projectTitle: 'Verified Capstone App',
    referenceDate: refDate
  });
  assert.equal(upgradeCheck.eligible, true);
  assert.equal(upgradeCheck.isUpgrade, true);
  assert.equal(upgradeCheck.code, 'ELIGIBLE_FOR_UPGRADE');

  // Blocks Downgrade from Completion -> Participation
  const downgradeBlock = evaluateDualCertificateEligibility({
    registration: { ...reg, cert_email_status: 'sent' },
    student: { ...student, status: 'Completed', selected_project: 'Verified Capstone App' },
    existingCertOutbox: { status: 'sent', payload: { certificateType: 'completion' } },
    requestedType: CERTIFICATE_TYPES.PARTICIPATION,
    trainingVerified: true,
    referenceDate: refDate
  });
  assert.equal(downgradeBlock.eligible, false);
  assert.equal(downgradeBlock.code, 'ALREADY_COMPLETED');
});

await test('Certification labels match exact required strings', () => {
  assert.equal(getCertificationLabel('completion'), 'Internship Completion – Project Verified');
  assert.equal(getCertificationLabel('participation'), 'Internship Participation – Training Verified');
});

// 9. Early Project Completion Scheduling & Premature Release Guard
await test('Early project completion allows scheduling for completion date while blocking premature public release', () => {
  const reg = {
    status: 'Approved',
    intern_number: 'DES/INT/2026/0410',
    end_date: '2027-01-05',
    cert_email_status: null
  };
  const student = { id: 's-early', status: 'Active', progress_percentage: 90 };
  const beforeEndRef = new Date('2026-12-09T06:00:00Z');
  const onEndRef = new Date('2027-01-05T06:00:00Z');

  // Immediate issuance before end date MUST still fail
  const immediateBlock = evaluateDualCertificateEligibility({
    registration: reg,
    student,
    requestedType: CERTIFICATE_TYPES.COMPLETION,
    projectApproved: true,
    projectTitle: 'Early Capstone Project',
    allowScheduleBeforeEndDate: false,
    referenceDate: beforeEndRef
  });
  assert.equal(immediateBlock.eligible, false);
  assert.equal(immediateBlock.code, 'INTERNSHIP_NOT_ENDED');

  // Explicit scheduling before end date with approved project + title succeeds as ELIGIBLE_FOR_SCHEDULE
  const schedOk = evaluateDualCertificateEligibility({
    registration: reg,
    student,
    requestedType: CERTIFICATE_TYPES.COMPLETION,
    projectApproved: true,
    projectTitle: 'Early Capstone Project',
    allowScheduleBeforeEndDate: true,
    referenceDate: beforeEndRef
  });
  assert.equal(schedOk.eligible, true);
  assert.equal(schedOk.code, 'ELIGIBLE_FOR_SCHEDULE');
  assert.equal(schedOk.shouldSchedule, true);
  assert.equal(schedOk.scheduledForYmd, '2027-01-05');

  // Scheduling without project approval still fails
  const schedNoApprove = evaluateDualCertificateEligibility({
    registration: reg,
    student,
    requestedType: CERTIFICATE_TYPES.COMPLETION,
    projectApproved: false,
    projectTitle: 'Early Capstone Project',
    allowScheduleBeforeEndDate: true,
    referenceDate: beforeEndRef
  });
  assert.equal(schedNoApprove.eligible, false);
  assert.equal(schedNoApprove.code, 'PROJECT_NOT_APPROVED');

  // Public verification blocks scheduled certificate BEFORE completion date
  const regScheduled = { ...reg, cert_email_status: 'scheduled' };
  const earlyVerify = validateCertificateEligibility({
    registration: regScheduled,
    student: { ...student, status: 'Completed' },
    mode: 'verify',
    referenceDate: beforeEndRef
  });
  assert.equal(earlyVerify.eligible, false);
  assert.equal(earlyVerify.code, 'CERTIFICATE_SCHEDULED');

  // Public verification unlocks automatically ON the completion date
  const onDateVerify = validateCertificateEligibility({
    registration: regScheduled,
    student: { ...student, status: 'Completed' },
    mode: 'verify',
    referenceDate: onEndRef
  });
  assert.equal(onDateVerify.eligible, true);
  assert.equal(onDateVerify.code, 'VERIFIED');
});

console.log(`\nResult: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
