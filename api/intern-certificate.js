import { supabaseAdmin } from './_lib/supabaseServer.js';
import {
  deriveCertificateId,
  deriveInternIdCandidates,
  buildVerificationUrl,
  validateCertificateEligibility
} from './_lib/certificateUtils.js';
import { generateCertificatePdf } from './_lib/certificatePdfGenerator.js';
import { formatKolkataDate } from './_lib/pdfGenerator.js';

/**
 * POST /api/intern-certificate
 *
 * Public "Get Your Certificate" portal endpoint for interns.
 * Allows an intern to enter their Registered Email (and optionally Intern ID / Certificate ID)
 * to check if Admin has approved & issued their completion certificate and download the
 * official 2-page PDF (with dynamic text fitting & signed verification QR code).
 *
 * Strictly read-only Supabase queries — never stores PDFs, QR codes, or Certificate IDs.
 * Only permits download after validating registration approval AND Admin completion/issuance.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Content-Type', 'application/json');
    return res.status(405).json({ verified: false, error: 'Method not allowed' });
  }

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
    // 1. Read-only lookup of registrations matching this email
    const { data: regRows, error: regErr } = await supabaseAdmin
      .from('registrations')
      .select('id, full_name, email, college, department, domain, mode, internship_duration, start_date, end_date, intern_number, status, cert_email_status, cert_email_sent_at, created_at')
      .ilike('email', cleanEmail)
      .order('created_at', { ascending: false })
      .limit(20);

    if (regErr) {
      throw regErr;
    }

    let matchingRegs = regRows || [];

    // If intern also entered an Intern ID or Certificate ID, strictly filter by it
    if (codeCandidates.length > 0) {
      const lowerSet = new Set(codeCandidates.map((c) => c.toLowerCase()));
      matchingRegs = matchingRegs.filter(
        (r) => r.intern_number && lowerSet.has(r.intern_number.trim().toLowerCase())
      );
    }

    // Prefer an issued/approved registration if student registered multiple times
    let registration =
      matchingRegs.find((r) => r.status === 'Approved' && r.cert_email_status === 'sent') ||
      matchingRegs.find((r) => r.status === 'Approved' && r.intern_number) ||
      matchingRegs[0] ||
      null;

    // 2. Read-only lookup in students table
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
        student =
          filteredStudents.find((s) => s.status === 'Completed') ||
          filteredStudents[0] ||
          null;
      }
    }

    // If student found without registration yet, fetch linked registration read-only
    if (!registration && student?.registration_id) {
      const { data: linkedReg } = await supabaseAdmin
        .from('registrations')
        .select('id, full_name, email, college, department, domain, mode, internship_duration, start_date, end_date, intern_number, status, cert_email_status, cert_email_sent_at, created_at')
        .eq('id', student.registration_id)
        .maybeSingle();
      if (linkedReg) registration = linkedReg;
    }

    // 3. Read-only lookup in legacy certificates table (fallback for older manually linked records)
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
          legacyRows.find((c) => c.certificate_code && lowerSet.has(c.certificate_code.trim().toLowerCase())) ||
          null;
      } else {
        legacyCert = legacyRows[0];
      }
    }

    // 4. Validate registration approval & Admin certificate issuance/completion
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
        eligibility.code === 'CERTIFICATE_NOT_ISSUED'
          ? 'Your internship record was found, but your completion certificate has not been approved & issued by the Admin yet. Please check back once your internship & project are approved.'
          : eligibility.code === 'NOT_FOUND'
            ? 'No matching internship record was found for this email and code. Please double-check your registered email address or Intern ID.'
            : eligibility.message;

      return res.status(statusCode).json({
        verified: false,
        code: eligibility.code,
        error: friendlyMessage
      });
    }

    // 5. Read-only lookup for latest CERTIFICATE_DISPATCH projectTitle & issueDate
    let outboxProjectTitle = null;
    let outboxProcessedAt = null;
    if (registration?.id) {
      const { data: certOutbox } = await supabaseAdmin
        .from('email_outbox')
        .select('payload, processed_at, status')
        .eq('registration_id', registration.id)
        .eq('event_type', 'CERTIFICATE_DISPATCH')
        .eq('status', 'sent')
        .order('processed_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (certOutbox) {
        outboxProjectTitle = certOutbox.payload?.projectTitle || null;
        outboxProcessedAt = certOutbox.processed_at || null;
      }
    }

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
      student?.selected_project ||
      outboxProjectTitle ||
      `${resolvedDomain} Capstone Project`;
    const resolvedIssueDate =
      registration?.cert_email_sent_at ||
      outboxProcessedAt ||
      legacyCert?.created_at ||
      new Date();

    // 6. Action: DOWNLOAD official 2-page PDF directly
    if (action === 'download') {
      const pdfResult = await generateCertificatePdf({
        fullName: resolvedName,
        internNumber: resolvedInternId,
        college: resolvedCollege,
        domain: resolvedDomain,
        mode: resolvedMode,
        internshipDuration: resolvedDuration,
        startDate: resolvedStart,
        endDate: resolvedEnd,
        projectTitle: resolvedProjectTitle,
        issueDate: resolvedIssueDate,
        registrationId: registration?.id || null
      });

      const safeName = resolvedName.replace(/[^a-zA-Z0-9]/g, '_');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="DAKH_Certificate_${safeName}.pdf"`);
      res.setHeader('X-Certificate-ID', pdfResult.certificateId);
      return res.status(200).send(pdfResult.pdfBuffer);
    }

    // 7. Action: VERIFY — return verified details for the portal UI
    let verificationUrl = null;
    try {
      verificationUrl = buildVerificationUrl({
        internId: resolvedInternId,
        registrationId: registration?.id || null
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
        internId: resolvedInternId,
        certificate_code: resolvedCertificateId,
        certificateId: resolvedCertificateId,
        verificationUrl,
        legacyLink: legacyCert?.certificate_link || null
      }
    });
  } catch (err) {
    console.error('[intern-certificate] Error:', err);
    res.setHeader('Content-Type', 'application/json');
    return res.status(500).json({
      verified: false,
      code: 'SERVER_ERROR',
      error: 'An error occurred while fetching your certificate. Please try again.'
    });
  }
}
