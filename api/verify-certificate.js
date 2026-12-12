import { supabaseAdmin } from './_lib/supabaseServer.js';
import {
  CERTIFICATE_TYPES,
  normalizeCertificateType,
  getCertificationLabel,
  deriveCertificateId,
  deriveInternIdCandidates,
  verifySignedVerificationToken,
  buildVerificationUrl,
  validateCertificateEligibility
} from './_lib/certificateUtils.js';
import { generateCertificatePdf } from './_lib/certificatePdfGenerator.js';
import { formatKolkataDate } from './_lib/pdfGenerator.js';
import { checkRateLimit, getClientIp } from './_lib/securityUtils.js';
import { lookupAchievementCertificateById } from './_lib/growthAchievementService.js';
import { formatAchievementIssueDate } from './_lib/achievementCertificateGenerator.js';

/**
 * POST /api/verify-certificate
 * Intern "Get Your Certificate" portal endpoint: verifies registered email (+ optional ID)
 * and streams the official 2-page PDF when action === 'download' after Admin approval.
 */
async function handleInternPortalPost(req, res) {
  const { email, code = '', action = 'verify' } = req.body || {};
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const cleanCode = typeof code === 'string' ? code.trim() : '';

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.setHeader('Content-Type', 'application/json');
    return res.status(400).json({
      verified: false,
      code: 'INVALID_EMAIL',
      error: 'Please enter a valid registered email address.'
    });
  }

  const codeCandidates = cleanCode ? deriveInternIdCandidates(cleanCode) : [];

  try {
    const { data: regRows, error: regErr } = await supabaseAdmin
      .from('registrations')
      .select('*')
      .ilike('email', cleanEmail)
      .order('created_at', { ascending: false })
      .limit(20);

    if (regErr) throw regErr;

    let matchingRegs = regRows || [];
    if (codeCandidates.length > 0) {
      const lowerSet = new Set(codeCandidates.map((c) => c.toLowerCase()));
      matchingRegs = matchingRegs.filter(
        (r) => r.intern_number && lowerSet.has(r.intern_number.trim().toLowerCase())
      );
    }

    let registration =
      matchingRegs.find((r) => r.status === 'Approved' && r.cert_email_status === 'sent') ||
      matchingRegs.find((r) => r.status === 'Approved' && r.intern_number) ||
      matchingRegs[0] ||
      null;

    let student = null;
    if (registration?.id) {
      const { data: sRow } = await supabaseAdmin
        .from('students')
        .select('id, registration_id, full_name, email, intern_number, domain, status, selected_project, duration, start_date, end_date, created_at')
        .eq('registration_id', registration.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (sRow) student = sRow;
    }

    if (!student) {
      const { data: sByEmail } = await supabaseAdmin
        .from('students')
        .select('id, registration_id, full_name, email, intern_number, domain, status, selected_project, duration, start_date, end_date, created_at')
        .ilike('email', cleanEmail)
        .order('created_at', { ascending: false })
        .limit(10);

      if (sByEmail && sByEmail.length > 0) {
        let filteredStudents = sByEmail;
        if (codeCandidates.length > 0) {
          const lowerSet = new Set(codeCandidates.map((c) => c.toLowerCase()));
          filteredStudents = filteredStudents.filter(
            (s) => s.intern_number && lowerSet.has(s.intern_number.trim().toLowerCase())
          );
        }
        student = filteredStudents.find((s) => s.status === 'Completed') || filteredStudents[0] || null;
      }
    }

    if (!registration && student?.registration_id) {
      const { data: linkedReg } = await supabaseAdmin
        .from('registrations')
        .select('*')
        .eq('id', student.registration_id)
        .maybeSingle();
      if (linkedReg) registration = linkedReg;
    }

    let legacyCert = null;
    const { data: legacyRows } = await supabaseAdmin
      .from('certificates')
      .select('*')
      .ilike('email', cleanEmail)
      .order('created_at', { ascending: false })
      .limit(10);

    if (legacyRows && legacyRows.length > 0) {
      if (codeCandidates.length > 0) {
        const lowerSet = new Set(codeCandidates.map((c) => c.toLowerCase()));
        legacyCert =
          legacyRows.find((c) => c.certificate_code && lowerSet.has(c.certificate_code.trim().toLowerCase())) || null;
      } else {
        legacyCert = legacyRows[0];
      }
    }

    const eligibility = validateCertificateEligibility({
      registration,
      student,
      legacyCert,
      mode: 'verify'
    });

    if (!eligibility.eligible) {
      res.setHeader('Content-Type', 'application/json');
      const statusCode = eligibility.code === 'NOT_FOUND' ? 404 : 403;
      const friendlyMessage =
        eligibility.code === 'CERTIFICATE_SCHEDULED'
          ? eligibility.message
          : eligibility.code === 'CERTIFICATE_NOT_ISSUED'
            ? 'Your internship record was found, but your certificate has not been approved & issued by the Admin yet. Please check back once your internship & project are approved.'
            : eligibility.code === 'NOT_FOUND'
              ? 'No matching internship record was found for this email and code. Please double-check your registered email address or Intern ID.'
              : eligibility.message;

      return res.status(statusCode).json({
        verified: false,
        code: eligibility.code,
        scheduledForYmd: eligibility.scheduledForYmd || null,
        error: friendlyMessage
      });
    }

    let outboxPayload = null;
    let outboxProcessedAt = null;
    if (registration?.id) {
      const { data: certOutbox } = await supabaseAdmin
        .from('email_outbox')
        .select('payload, processed_at, status')
        .eq('registration_id', registration.id)
        .eq('event_type', 'CERTIFICATE_DISPATCH')
        .in('status', ['sent', 'scheduled'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (certOutbox) {
        outboxPayload = certOutbox.payload || null;
        outboxProcessedAt = certOutbox.processed_at || null;
      }
    }

    const activeCertificateType = normalizeCertificateType(
      outboxPayload?.certificateType || CERTIFICATE_TYPES.COMPLETION
    );
    const activeCertificationLabel = getCertificationLabel(activeCertificateType);

    const resolvedInternId = eligibility.internNumber;
    const resolvedCertificateId = deriveCertificateId(resolvedInternId);
    const resolvedName = registration?.full_name || student?.full_name || legacyCert?.full_name || 'Verified Intern';
    const resolvedCollege = registration?.college || 'Verified Institution';
    const resolvedDomain = registration?.domain || student?.domain || legacyCert?.domain || 'Internship Program';
    const resolvedMode = registration?.mode || 'Online';
    const resolvedStart = registration?.start_date || student?.start_date || null;
    const resolvedEnd = registration?.end_date || student?.end_date || null;
    const resolvedDuration =
      registration?.internship_duration ||
      student?.duration ||
      (resolvedStart && resolvedEnd ? `${resolvedStart} to ${resolvedEnd}` : '30 Days');
    const resolvedProjectTitle =
      activeCertificateType === CERTIFICATE_TYPES.COMPLETION
        ? (student?.selected_project || outboxPayload?.projectTitle || `${resolvedDomain} Capstone Project`)
        : null;
    const resolvedIssueDate =
      outboxPayload?.issueDate ||
      registration?.cert_email_sent_at ||
      outboxProcessedAt ||
      legacyCert?.created_at ||
      new Date();

    if (action === 'download') {
      const pdfResult = await generateCertificatePdf({
        certificateType: activeCertificateType,
        fullName: resolvedName,
        internNumber: resolvedInternId,
        college: resolvedCollege,
        domain: resolvedDomain,
        mode: resolvedMode,
        internshipDuration: resolvedDuration,
        startDate: resolvedStart,
        endDate: resolvedEnd,
        projectTitle: resolvedProjectTitle || '',
        issueDate: resolvedIssueDate,
        registrationId: registration?.id || null
      });

      const safeName = resolvedName.replace(/[^a-zA-Z0-9]/g, '_');
      const filePrefix =
        activeCertificateType === CERTIFICATE_TYPES.PARTICIPATION
          ? 'DAKH_Training_Participation_Certificate'
          : 'DAKH_Internship_Certificate';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filePrefix}_${safeName}.pdf"`);
      res.setHeader('X-Certificate-ID', pdfResult.certificateId);
      res.setHeader('X-Certificate-Type', activeCertificateType);
      return res.status(200).send(pdfResult.pdfBuffer);
    }

    let verificationUrl = null;
    try {
      verificationUrl = buildVerificationUrl({
        internId: resolvedInternId,
        registrationId: registration?.id || null,
        certificateType: activeCertificateType
      });
    } catch {}

    res.setHeader('Content-Type', 'application/json');
    return res.status(200).json({
      verified: true,
      certificate: {
        full_name: resolvedName,
        domain: resolvedDomain,
        college: resolvedCollege,
        mode: resolvedMode,
        duration: resolvedDuration,
        startDate: resolvedStart ? formatKolkataDate(resolvedStart) : null,
        endDate: resolvedEnd ? formatKolkataDate(resolvedEnd) : null,
        issueDate: formatKolkataDate(resolvedIssueDate),
        projectTitle: resolvedProjectTitle,
        certificateType: activeCertificateType,
        certificationType: activeCertificationLabel,
        internId: resolvedInternId,
        certificate_code: resolvedCertificateId,
        certificateId: resolvedCertificateId,
        verificationUrl,
        legacyLink: legacyCert?.certificate_link || null
      }
    });
  } catch (err) {
    console.error('[verify-certificate POST] Error:', err);
    res.setHeader('Content-Type', 'application/json');
    return res.status(500).json({
      verified: false,
      code: 'SERVER_ERROR',
      error: 'An error occurred while fetching your certificate. Please try again.'
    });
  }
}

/**
 * GET /api/verify-certificate
 *
 * Public read-only certificate verification endpoint.
 * Supports:
 *   1. Automatic QR verification: ?token=<HMAC-signed token> (no login or manual input required)
 *   2. Manual ID verification:    ?id=<Intern ID or Certificate ID>
 *      (e.g. DES/INT/2026/0078 OR DES/CERT/2026/0078)
 *
 * Strict constraints:
 *   - Read-only Supabase queries ONLY (zero writes, zero new tables/columns).
 *   - Never stores PDFs, QR codes, or verification records.
 *   - Displays certificate details ONLY after validating token/ID AND confirming
 *     existing approval and certificate issuance status.
 */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  const ip = getClientIp(req);
  const rl = checkRateLimit(`verify-cert:${ip}`, 30, 60_000);
  if (!rl.allowed) {
    res.setHeader('Content-Type', 'application/json');
    return res.status(429).json({
      verified: false,
      code: 'RATE_LIMITED',
      message: `Too many verification requests. Please retry in ${rl.retryAfterSec} seconds.`
    });
  }

  if (req.method === 'POST') {
    return handleInternPortalPost(req, res);
  }

  res.setHeader('Content-Type', 'application/json');
  if (req.method !== 'GET') {
    return res.status(405).json({ verified: false, code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.' });
  }

  const rawToken = typeof req.query?.token === 'string' ? req.query.token.trim() : '';
  const rawId = typeof req.query?.id === 'string' ? req.query.id.trim() : '';

  if (!rawToken && !rawId) {
    return res.status(400).json({
      verified: false,
      code: 'MISSING_IDENTIFIER',
      message: 'Please scan a certificate QR code or enter a valid Intern ID / Certificate ID.'
    });
  }

  let lookupMode = 'manual';
  let candidateIds = [];
  let tokenRegistrationId = null;
  let tokenCertificateType = null;

  if (rawToken) {
    lookupMode = 'qr_token';
    const tokenCheck = verifySignedVerificationToken(rawToken);
    if (!tokenCheck.valid) {
      return res.status(401).json({
        verified: false,
        code: 'INVALID_TOKEN',
        message: 'This QR verification link is invalid or has been tampered with. Please verify manually using the Intern ID or Certificate ID.'
      });
    }
    candidateIds = deriveInternIdCandidates(tokenCheck.internId);
    tokenRegistrationId = tokenCheck.registrationId || null;
    tokenCertificateType = tokenCheck.certificateType || null;
  } else {
    if (rawId.length < 4 || rawId.length > 64) {
      return res.status(400).json({
        verified: false,
        code: 'INVALID_ID_FORMAT',
        message: 'Please enter a valid Intern ID (e.g. DES/INT/2026/0078) or Certificate ID (e.g. DES/CERT/2026/0078).'
      });
    }
    candidateIds = deriveInternIdCandidates(rawId);
  }

  try {
    // 0. Check DAKH Growth Network Certificate of Achievement records (e.g. DES/GROWTH/2026/000001)
    if (lookupMode === 'manual' && /^DES\/GROWTH\//i.test(rawId)) {
      const achCert = await lookupAchievementCertificateById(rawId);
      if (!achCert) {
        return res.status(404).json({
          verified: false,
          code: 'NOT_FOUND',
          message: 'No Certificate of Achievement was found for this Certificate ID.'
        });
      }
      if (achCert.status !== 'Issued') {
        return res.status(403).json({
          verified: false,
          code: 'CERTIFICATE_REVOKED',
          message: 'This Certificate of Achievement has been revoked and is no longer valid.'
        });
      }
      return res.status(200).json({
        verified: true,
        lookupMode: 'achievement_id',
        superseded: false,
        supersededNotice: null,
        certificate: {
          certificateId: achCert.certificate_id,
          internId: null,
          certificateType: 'growth_achievement',
          certificationType: 'Certificate of Achievement — DAKH Growth Network',
          achievementTitle: 'Certificate of Achievement',
          recipientName: achCert.recipient_name,
          studentName: achCert.recipient_name,
          organization: 'DAKH EDU SOLUTIONS',
          issueDate: formatAchievementIssueDate(achCert.issue_date),
          status: 'Verified & Active'
        }
      });
    }

    // 1. Read-only lookup in registrations table
    let registration = null;

    if (tokenRegistrationId) {
      const { data: byRegId } = await supabaseAdmin
        .from('registrations')
        .select('*')
        .eq('id', tokenRegistrationId)
        .maybeSingle();
      if (byRegId) registration = byRegId;
    }

    if (!registration && candidateIds.length > 0) {
      const { data: regRows } = await supabaseAdmin
        .from('registrations')
        .select('*')
        .in('intern_number', candidateIds)
        .order('created_at', { ascending: false })
        .limit(5);

      if (regRows && regRows.length > 0) {
        registration = regRows.find((r) => r.status === 'Approved') || regRows[0];
      }
    }

    // Case-insensitive fallback if exact .in() missed mixed-case input
    if (!registration && candidateIds.length > 0) {
      for (const cand of candidateIds.slice(0, 3)) {
        const { data: ilikeRow } = await supabaseAdmin
          .from('registrations')
          .select('*')
          .ilike('intern_number', cand)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (ilikeRow) {
          registration = ilikeRow;
          break;
        }
      }
    }

    // 2. Read-only lookup in students table
    let student = null;
    if (registration?.id) {
      const { data: sByReg } = await supabaseAdmin
        .from('students')
        .select('id, registration_id, full_name, intern_number, domain, status, selected_project, duration, start_date, end_date, created_at')
        .eq('registration_id', registration.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (sByReg) student = sByReg;
    }

    if (!student && candidateIds.length > 0) {
      const { data: sById } = await supabaseAdmin
        .from('students')
        .select('id, registration_id, full_name, intern_number, domain, status, selected_project, duration, start_date, end_date, created_at')
        .in('intern_number', candidateIds)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (sById) student = sById;
    }

    // If student was found but registration wasn't yet linked, load linked registration read-only
    if (!registration && student?.registration_id) {
      const { data: linkedReg } = await supabaseAdmin
        .from('registrations')
        .select('id, full_name, college, department, domain, mode, internship_duration, start_date, end_date, intern_number, status, cert_email_status, cert_email_sent_at, created_at')
        .eq('id', student.registration_id)
        .maybeSingle();
      if (linkedReg) registration = linkedReg;
    }

    // 3. Read-only check against existing legacy certificates table (if present)
    let legacyCert = null;
    if (candidateIds.length > 0) {
      const { data: certRow } = await supabaseAdmin
        .from('certificates')
        .select('id, full_name, certificate_code, domain, created_at')
        .in('certificate_code', candidateIds)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (certRow) legacyCert = certRow;
    }

    // 4. Validate registration approval & certificate issuance status
    const eligibility = validateCertificateEligibility({
      registration,
      student,
      legacyCert,
      mode: 'verify'
    });

    if (!eligibility.eligible) {
      const statusCode = eligibility.code === 'NOT_FOUND' ? 404 : 403;
      return res.status(statusCode).json({
        verified: false,
        code: eligibility.code,
        message: eligibility.message
      });
    }

    // 5. Read-only lookup of active certificate type, project title, upgrade/superseded metadata & issue date
    let outboxPayload = null;
    let outboxProcessedAt = null;
    if (registration?.id) {
      const { data: certOutbox } = await supabaseAdmin
        .from('email_outbox')
        .select('payload, processed_at, status')
        .eq('registration_id', registration.id)
        .eq('event_type', 'CERTIFICATE_DISPATCH')
        .in('status', ['sent', 'scheduled'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (certOutbox) {
        outboxPayload = certOutbox.payload || null;
        outboxProcessedAt = certOutbox.processed_at || null;
      }
    }

    const activeCertificateType = normalizeCertificateType(
      outboxPayload?.certificateType || CERTIFICATE_TYPES.COMPLETION
    );
    const activeCertificationLabel = getCertificationLabel(activeCertificateType);

    // Detect if the scanned QR token belongs to a previous Training Participation certificate
    // that has since been superseded by an upgraded Project Completion certificate
    const isSupersededQr =
      lookupMode === 'qr_token' &&
      tokenCertificateType === CERTIFICATE_TYPES.PARTICIPATION &&
      activeCertificateType === CERTIFICATE_TYPES.COMPLETION;

    const resolvedInternId = eligibility.internNumber;
    const resolvedCertificateId = deriveCertificateId(resolvedInternId);
    const resolvedStart = registration?.start_date || student?.start_date || null;
    const resolvedEnd = registration?.end_date || student?.end_date || null;
    const resolvedDuration =
      registration?.internship_duration ||
      student?.duration ||
      (resolvedStart && resolvedEnd ? `${resolvedStart} to ${resolvedEnd}` : '30 Days');
    const resolvedIssueDate =
      outboxPayload?.issueDate ||
      registration?.cert_email_sent_at ||
      outboxProcessedAt ||
      legacyCert?.created_at ||
      null;
    const resolvedProjectTitle =
      activeCertificateType === CERTIFICATE_TYPES.COMPLETION
        ? (student?.selected_project || outboxPayload?.projectTitle || `${registration?.domain || student?.domain || 'Internship'} Capstone Project`)
        : null;

    // Return ONLY verified public certificate details (no private phone, UTR, or personal email!)
    return res.status(200).json({
      verified: true,
      lookupMode,
      superseded: isSupersededQr,
      supersededNotice: isSupersededQr
        ? 'This Training Participation Certificate has been superseded because the intern successfully completed and received approval for their final project. The active upgraded credential is displayed below.'
        : null,
      certificate: {
        certificateId: resolvedCertificateId,
        internId: resolvedInternId,
        certificateType: activeCertificateType,
        certificationType: activeCertificationLabel,
        upgradedFromParticipation: Boolean(outboxPayload?.upgradedFromParticipation || outboxPayload?.previousSuperseded),
        previousSuperseded: outboxPayload?.previousSuperseded || null,
        studentName: registration?.full_name || student?.full_name || legacyCert?.full_name || 'Verified Intern',
        college: registration?.college || 'Verified Institution',
        department: registration?.department || null,
        domain: registration?.domain || student?.domain || legacyCert?.domain || 'Internship Program',
        duration: resolvedDuration,
        mode: registration?.mode || 'Online',
        startDate: resolvedStart ? formatKolkataDate(resolvedStart) : null,
        endDate: resolvedEnd ? formatKolkataDate(resolvedEnd) : null,
        issueDate: resolvedIssueDate ? formatKolkataDate(resolvedIssueDate) : null,
        projectTitle: resolvedProjectTitle,
        organization: 'DAKH EDU SOLUTIONS',
        status: isSupersededQr ? 'Upgraded & Active (Previous Participation Superseded)' : 'Verified & Issued'
      }
    });
  } catch (err) {
    console.error('[verify-certificate] Unexpected error:', err);
    return res.status(500).json({
      verified: false,
      code: 'VERIFICATION_ERROR',
      message: 'Unable to verify this certificate right now. Please try again shortly.'
    });
  }
}
