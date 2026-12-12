import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';

import {
  ACHIEVEMENT_PDF_SPECS,
  formatAchievementIssueDate,
  generateAchievementCertificatePdf
} from '../api/_lib/achievementCertificateGenerator.js';
import {
  ACHIEVEMENT_CERTIFICATE_TYPE,
  ACHIEVEMENT_THRESHOLD,
  computeAchievementProgress,
  getOrAutoIssueAchievementCertificate,
  lookupAchievementCertificateById
} from '../api/_lib/growthAchievementService.js';

/**
 * In-memory mock Supabase client supporting table queries & RPC concurrency test.
 */
function createMockSupabase() {
  const rows = [];
  let seq = 0;

  return {
    rows,
    from(table) {
      assert.equal(table, 'growth_achievement_certificates');
      const filters = {};
      return {
        select() {
          return this;
        },
        eq(col, val) {
          filters[col] = val;
          return this;
        },
        ilike(col, val) {
          filters[`ilike:${col}`] = String(val).toLowerCase();
          return this;
        },
        order() {
          return this;
        },
        limit() {
          return this;
        },
        async maybeSingle() {
          const match = rows.find((r) => {
            for (const [k, v] of Object.entries(filters)) {
              if (k.startsWith('ilike:')) {
                const realCol = k.slice(6);
                if (String(r[realCol] || '').toLowerCase() !== v) return false;
              } else if (r[k] !== v) {
                return false;
              }
            }
            return true;
          });
          return { data: match || null, error: null };
        }
      };
    },
    async rpc(fnName, params) {
      assert.equal(fnName, 'issue_growth_achievement_certificate');
      // Simulate slight async delay to test simultaneous duplicate issuance safety
      await new Promise((r) => setTimeout(r, 15));
      const existing = rows.find(
        (r) =>
          r.member_id === params.p_member_id &&
          r.achievement_type === params.p_achievement_type
      );
      if (existing) {
        return { data: existing, error: null };
      }
      seq += 1;
      const newRow = {
        id: `cert-uuid-${seq}`,
        member_id: params.p_member_id,
        certificate_id: `DES/GROWTH/2026/${String(seq).padStart(6, '0')}`,
        recipient_name: params.p_recipient_name.trim(),
        issue_date: '2026-12-12T10:30:00.000Z',
        achievement_type: params.p_achievement_type,
        milestone_threshold: params.p_milestone_threshold,
        verified_referrals_at_issue: params.p_verified_referrals,
        status: 'Issued',
        celebration_seen_at: null
      };
      rows.push(newRow);
      return { data: newRow, error: null };
    }
  };
}

test('1. Progress calculation for 0 through 9 verified referrals (10% per referral, ineligible)', () => {
  for (let count = 0; count <= 9; count++) {
    const p = computeAchievementProgress(count, ACHIEVEMENT_THRESHOLD);
    assert.equal(p.verifiedReferrals, count);
    assert.equal(p.completionPercent, count * 10);
    assert.equal(p.remainingReferrals, 10 - count);
    assert.equal(p.eligible, false);
  }
});

test('2. Progress calculation for exactly 10 and >10 verified referrals (100% unlocked)', () => {
  for (const count of [10, 11, 65, 500, 2000]) {
    const p = computeAchievementProgress(count, ACHIEVEMENT_THRESHOLD);
    assert.equal(p.verifiedReferrals, count);
    assert.equal(p.clampedCount, 10);
    assert.equal(p.completionPercent, 100);
    assert.equal(p.remainingReferrals, 0);
    assert.equal(p.eligible, true);
  }
});

test('3. Auto-issuance blocks <10 referrals and issues once at >=10 without regenerating ID/date', async () => {
  const mockDb = createMockSupabase();
  const member = {
    id: 'member-101',
    full_name: 'Ananya Subramanian',
    role: 'growth_associate'
  };

  // Below threshold (9 referrals) -> must NOT issue
  const res9 = await getOrAutoIssueAchievementCertificate(member, 9, mockDb);
  assert.equal(res9.eligible, false);
  assert.equal(res9.certificate, null);
  assert.equal(mockDb.rows.length, 0);

  // Exactly 10 referrals -> auto-issues DES/GROWTH/2026/000001
  const res10 = await getOrAutoIssueAchievementCertificate(member, 10, mockDb);
  assert.equal(res10.eligible, true);
  assert.ok(res10.certificate);
  assert.equal(res10.certificate.certificateId, 'DES/GROWTH/2026/000001');
  assert.equal(res10.certificate.recipientName, 'Ananya Subramanian');
  assert.equal(res10.certificate.issueDate, '12 Dec 2026');
  assert.equal(res10.certificate.achievementType, ACHIEVEMENT_CERTIFICATE_TYPE);
  assert.equal(mockDb.rows.length, 1);

  // More than 10 referrals (e.g. 25) -> returns exact same certificateId & issueDate
  const res25 = await getOrAutoIssueAchievementCertificate(member, 25, mockDb);
  assert.equal(res25.certificate.certificateId, res10.certificate.certificateId);
  assert.equal(res25.certificate.issueDateIso, res10.certificate.issueDateIso);
  assert.equal(mockDb.rows.length, 1);
});

test('4. Concurrent issuance prevention returns single immutable certificate across parallel calls', async () => {
  const mockDb = createMockSupabase();
  const member = {
    id: 'member-race-202',
    full_name: 'Karthik Rajendran',
    role: 'growth_partner'
  };

  const [a, b, c] = await Promise.all([
    getOrAutoIssueAchievementCertificate(member, 12, mockDb),
    getOrAutoIssueAchievementCertificate(member, 12, mockDb),
    getOrAutoIssueAchievementCertificate(member, 12, mockDb)
  ]);

  assert.equal(mockDb.rows.length, 1);
  assert.equal(a.certificate.certificateId, b.certificate.certificateId);
  assert.equal(b.certificate.certificateId, c.certificate.certificateId);
});

test('5. PDF personalization: exact A4 landscape dimensions, font embedding, centering & long name scaling', async () => {
  // Standard name -> 35 pt default
  const standard = await generateAchievementCertificatePdf({
    recipientName: 'Dhivakar Balakrishnan',
    certificateId: 'DES/GROWTH/2026/000001',
    issueDate: '2026-12-12T10:30:00.000Z'
  });

  assert.equal(standard.metadata.nameFontSize, ACHIEVEMENT_PDF_SPECS.NAME_DEFAULT_FONT_SIZE);
  assert.ok(standard.metadata.nameWidth <= ACHIEVEMENT_PDF_SPECS.NAME_MAX_WIDTH);
  assert.equal(standard.metadata.nameY, ACHIEVEMENT_PDF_SPECS.NAME_BASELINE_Y);
  assert.equal(standard.metadata.issueDate, '12 Dec 2026');
  // Check horizontal centering: x + width/2 === 420.945 (within 0.05 pt rounding)
  const centerStd = standard.metadata.nameX + standard.metadata.nameWidth / 2;
  assert.ok(Math.abs(centerStd - ACHIEVEMENT_PDF_SPECS.NAME_CENTER_X) < 0.05);

  // Verify PDF binary header & A4 landscape dimensions
  const loaded = await PDFDocument.load(standard.pdfBytes);
  assert.equal(loaded.getPageCount(), 1);
  const { width, height } = loaded.getPages()[0].getSize();
  assert.ok(Math.abs(width - ACHIEVEMENT_PDF_SPECS.PAGE_WIDTH) < 0.5);
  assert.ok(Math.abs(height - ACHIEVEMENT_PDF_SPECS.PAGE_HEIGHT) < 0.5);

  // Long candidate name (42 chars) -> auto-shrinks below 35 pt, >= 18 pt, fits <= 436 pt, preserves exact spelling
  const longName = 'Subramaniyam Balasubramanian Thiruvengadam';
  const longRes = await generateAchievementCertificatePdf({
    recipientName: longName,
    certificateId: 'DES/GROWTH/2026/000002',
    issueDate: '12 Dec 2026'
  });
  assert.equal(longRes.metadata.recipientName, longName);
  assert.ok(longRes.metadata.nameFontSize < ACHIEVEMENT_PDF_SPECS.NAME_DEFAULT_FONT_SIZE);
  assert.ok(longRes.metadata.nameFontSize >= ACHIEVEMENT_PDF_SPECS.NAME_MIN_FONT_SIZE);
  assert.ok(longRes.metadata.nameWidth <= ACHIEVEMENT_PDF_SPECS.NAME_MAX_WIDTH);
  const centerLong = longRes.metadata.nameX + longRes.metadata.nameWidth / 2;
  assert.ok(Math.abs(centerLong - ACHIEVEMENT_PDF_SPECS.NAME_CENTER_X) < 0.05);

  // Ultra-long name (57 chars) -> safely clamps at 18 pt minimum while preserving spelling & centering
  const ultraLongName = 'Venkatanarasimharajuvaripeta Subramaniyam Balasubramanian';
  const ultraRes = await generateAchievementCertificatePdf({
    recipientName: ultraLongName,
    certificateId: 'DES/GROWTH/2026/000003',
    issueDate: '12 Dec 2026'
  });
  assert.equal(ultraRes.metadata.recipientName, ultraLongName);
  assert.equal(ultraRes.metadata.nameFontSize, ACHIEVEMENT_PDF_SPECS.NAME_MIN_FONT_SIZE);
  const centerUltra = ultraRes.metadata.nameX + ultraRes.metadata.nameWidth / 2;
  assert.ok(Math.abs(centerUltra - ACHIEVEMENT_PDF_SPECS.NAME_CENTER_X) < 0.05);
});

test('6. Public certificate verification lookup matches issued DES/GROWTH IDs', async () => {
  const mockDb = createMockSupabase();
  const member = { id: 'member-verify', full_name: 'Priya Dharshini', role: 'growth_partner' };
  const issued = await getOrAutoIssueAchievementCertificate(member, 14, mockDb);

  const found = await lookupAchievementCertificateById(issued.certificate.certificateId, mockDb);
  assert.ok(found);
  assert.equal(found.recipient_name, 'Priya Dharshini');
  assert.equal(found.status, 'Issued');

  const missing = await lookupAchievementCertificateById('DES/GROWTH/2026/999999', mockDb);
  assert.equal(missing, null);
});

test('7. Security: signed template & fonts are private (never in public/ or src/) and API count <= 12', () => {
  const root = process.cwd();
  const publicFiles = fs.readdirSync(path.join(root, 'public'));
  assert.equal(
    publicFiles.some((f) => /achievement/i.test(f)),
    false,
    'Signed achievement template must never be inside public/'
  );
  assert.equal(
    fs.existsSync(path.join(root, 'api', '_lib', 'private', 'DAKH_Achievement_Certificate_Template.pdf')),
    true
  );
  assert.equal(
    fs.existsSync(path.join(root, 'api', '_lib', 'private', 'fonts', 'PlayfairDisplay-Italic.ttf')),
    true
  );
  assert.equal(
    fs.existsSync(path.join(root, 'api', '_lib', 'private', 'fonts', 'Jost-Regular.ttf')),
    true
  );

  const apiFiles = fs.readdirSync(path.join(root, 'api')).filter((f) => f.endsWith('.js'));
  assert.equal(apiFiles.length, 12, 'Vercel API function count must remain strictly 12');

  // Verify date formatter exact output
  assert.equal(formatAchievementIssueDate('2026-12-12T12:00:00Z'), '12 Dec 2026');
});

test('8. Unauthorized download prevention rejects missing/invalid bearer token with 401', async () => {
  const { default: handler } = await import('../api/submit-payment-utr.js');
  let statusCode = 200;
  let bodyPayload = null;
  const mockRes = {
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      bodyPayload = payload;
      return this;
    },
    send(payload) {
      bodyPayload = payload;
      return this;
    }
  };

  await handler(
    {
      method: 'POST',
      headers: {},
      body: { action: 'growth_hub_achievement_download' }
    },
    mockRes
  );

  assert.equal(statusCode, 401);
  assert.equal(bodyPayload?.authorized, false);
});
