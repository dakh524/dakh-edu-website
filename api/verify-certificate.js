import { supabaseAdmin } from './_lib/supabaseServer.js';
import {
  deriveCertificateId,
  deriveInternIdCandidates,
  verifySignedVerificationToken,
  validateCertificateEligibility
} from './_lib/certificateUtils.js';
import { formatKolkataDate } from './_lib/pdfGenerator.js';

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
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');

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
    // 1. Read-only lookup in registrations table
    let registration = null;

    if (tokenRegistrationId) {
      const { data: byRegId } = await supabaseAdmin
        .from('registrations')
        .select('id, full_name, college, department, domain, mode, internship_duration, start_date, end_date, intern_number, status, cert_email_status, cert_email_sent_at, created_at')
        .eq('id', tokenRegistrationId)
        .maybeSingle();
      if (byRegId) registration = byRegId;
    }

    if (!registration && candidateIds.length > 0) {
      const { data: regRows } = await supabaseAdmin
        .from('registrations')
        .select('id, full_name, college, department, domain, mode, internship_duration, start_date, end_date, intern_number, status, cert_email_status, cert_email_sent_at, created_at')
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
          .select('id, full_name, college, department, domain, mode, internship_duration, start_date, end_date, intern_number, status, cert_email_status, cert_email_sent_at, created_at')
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

    // 5. Read-only lookup of project title & issue date from latest CERTIFICATE_DISPATCH outbox job (if needed)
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
    const resolvedStart = registration?.start_date || student?.start_date || null;
    const resolvedEnd = registration?.end_date || student?.end_date || null;
    const resolvedDuration =
      registration?.internship_duration ||
      student?.duration ||
      (resolvedStart && resolvedEnd ? `${resolvedStart} to ${resolvedEnd}` : '30 Days');
    const resolvedIssueDate =
      registration?.cert_email_sent_at ||
      outboxProcessedAt ||
      legacyCert?.created_at ||
      null;
    const resolvedProjectTitle =
      student?.selected_project ||
      outboxProjectTitle ||
      `${registration?.domain || student?.domain || 'Internship'} Capstone Project`;

    // Return ONLY verified public certificate details (no private phone, UTR, or personal email!)
    return res.status(200).json({
      verified: true,
      lookupMode,
      certificate: {
        certificateId: resolvedCertificateId,
        internId: resolvedInternId,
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
        status: 'Verified & Issued'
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
