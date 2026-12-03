import { supabaseAdmin } from './_lib/supabaseServer.js';
import { generateCertificatePdf } from './_lib/certificatePdfGenerator.js';
import { validateCertificateEligibility } from './_lib/certificateUtils.js';

async function verifyAdminUser(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Missing or invalid Authorization header' };
  }
  const token = authHeader.split(' ')[1];
  const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(token);
  if (authErr || !user) {
    return { ok: false, status: 401, error: 'Unauthorized: Invalid session token' };
  }

  const allowedAdmins = [
    process.env.VITE_ADMIN_EMAIL,
    'ceo@dakhedusolutions.in',
    'dakhedusolution@gmail.com',
    'admin@dakhedusolutions.in'
  ].filter(Boolean);

  let isAdmin = allowedAdmins.includes(user.email);
  if (!isAdmin) {
    const { data: tm } = await supabaseAdmin
      .from('team_members')
      .select('role')
      .eq('email', user.email)
      .maybeSingle();
    if (tm && ['admin', 'ceo', 'superadmin'].includes(tm.role?.toLowerCase())) {
      isAdmin = true;
    }
  }

  if (!isAdmin) {
    return { ok: false, status: 403, error: 'Forbidden: Certificate access is restricted to Administrators only.' };
  }

  return { ok: true, user };
}

/**
 * GET /api/download-certificate?id=<registrationId>&projectTitle=<optional>
 *
 * Admin-only on-demand 2-page Certificate PDF generator & download.
 * - Strictly Admin authenticated (403 for students/team).
 * - Validates internship approval & certificate issuance/completion status.
 * - Generates Certificate ID dynamically (`DES/INT/...` -> `DES/CERT/...`), deterministic on every download.
 * - Embeds live HMAC-signed verification QR code.
 * - Never stores PDF, QR code, or Certificate ID in Supabase.
 */
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = await verifyAdminUser(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error });
  }

  const regId = req.query?.id || req.body?.id || req.body?.registrationId;
  const overrideProjectTitle = (req.query?.projectTitle || req.body?.projectTitle || '').trim();

  if (!regId) {
    return res.status(400).json({ error: 'Missing registration id parameter' });
  }

  try {
    // 1. Read-only fetch of registration, student, and latest cert outbox record
    const { data: reg, error: regErr } = await supabaseAdmin
      .from('registrations')
      .select('*')
      .eq('id', regId)
      .maybeSingle();

    if (regErr || !reg) {
      return res.status(404).json({ error: 'Registration not found' });
    }

    const { data: student } = await supabaseAdmin
      .from('students')
      .select('*')
      .eq('registration_id', reg.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    let legacyCert = null;
    if (reg.intern_number) {
      const { data: lc } = await supabaseAdmin
        .from('certificates')
        .select('id, certificate_code')
        .eq('certificate_code', reg.intern_number)
        .limit(1)
        .maybeSingle();
      if (lc) legacyCert = lc;
    }

    // 2. Validate internship approval and completion/issuance status before generating PDF
    const eligibility = validateCertificateEligibility({
      registration: reg,
      student,
      legacyCert,
      mode: 'verify'
    });

    if (!eligibility.eligible) {
      return res.status(400).json({
        error: eligibility.message,
        code: eligibility.code
      });
    }

    // Resolve project title (existing students.selected_project -> latest outbox payload -> override)
    let outboxProjectTitle = null;
    const { data: certOutbox } = await supabaseAdmin
      .from('email_outbox')
      .select('payload, processed_at')
      .eq('registration_id', reg.id)
      .eq('event_type', 'CERTIFICATE_DISPATCH')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (certOutbox?.payload?.projectTitle) {
      outboxProjectTitle = certOutbox.payload.projectTitle;
    }

    const resolvedProjectTitle =
      overrideProjectTitle ||
      student?.selected_project ||
      outboxProjectTitle ||
      `${reg.domain} Capstone Project`;

    const duration =
      reg.internship_duration ||
      student?.duration ||
      (reg.start_date && reg.end_date ? `${reg.start_date} to ${reg.end_date}` : '30 Days');

    const issueDate = reg.cert_email_sent_at || certOutbox?.processed_at || new Date();

    // 3. Dynamically generate official 2-page PDF with dynamic text fitting & QR code
    const result = await generateCertificatePdf({
      fullName: reg.full_name,
      internNumber: eligibility.internNumber,
      college: reg.college || 'Verified Institution',
      domain: reg.domain,
      mode: reg.mode || 'Online',
      internshipDuration: duration,
      startDate: reg.start_date || student?.start_date || null,
      endDate: reg.end_date || student?.end_date || null,
      projectTitle: resolvedProjectTitle,
      issueDate,
      registrationId: reg.id
    });

    const safeName = (reg.full_name || 'Intern').replace(/[^a-zA-Z0-9]/g, '_');
    const filename = `DAKH_Certificate_${safeName}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Certificate-ID', result.certificateId);
    if (result.warnings.length > 0) {
      res.setHeader('X-Certificate-Warnings', encodeURIComponent(JSON.stringify(result.warnings)));
    }
    return res.status(200).send(result.pdfBuffer);
  } catch (err) {
    console.error('[download-certificate] Error generating certificate PDF:', err);
    return res.status(500).json({ error: err.message || 'Failed to generate certificate PDF' });
  }
}
