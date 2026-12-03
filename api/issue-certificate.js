import { supabaseAdmin } from './_lib/supabaseServer.js';
import { processOutboxJobsInternal } from './_lib/outboxProcessor.js';
import { generateCertificatePdf } from './_lib/certificatePdfGenerator.js';
import { validateCertificateEligibility } from './_lib/certificateUtils.js';

/**
 * POST /api/issue-certificate
 *
 * Admin-only endpoint to approve an intern's project completion & automatically:
 *   1. Validate Admin role, registration approval, and assigned Intern ID.
 *   2. Mark existing student record as Completed & record confirmed Project Title (existing columns only).
 *   3. Pre-validate dynamic text fitting & generate the official 2-page Certificate PDF + signed QR code.
 *   4. Enqueue & immediately dispatch Stage 4 Email (CERTIFICATE_DISPATCH) with the PDF attached
 *      and signed verification link included (no PDF/QR/Certificate ID stored in Supabase).
 */
export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  // 1. Strict Admin Authentication
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Missing authorization header' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(token);
    if (authErr || !user) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Invalid session' });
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
      return res.status(403).json({ success: false, error: 'Forbidden: Only Administrators can issue completion certificates.' });
    }

    const { registrationId, projectTitle, forceDespiteWarnings = false } = req.body || {};
    if (!registrationId) {
      return res.status(400).json({ success: false, error: 'Missing registrationId' });
    }

    // 2. Load registration & existing student record
    const { data: reg, error: regErr } = await supabaseAdmin
      .from('registrations')
      .select('*')
      .eq('id', registrationId)
      .maybeSingle();

    if (regErr || !reg) {
      return res.status(404).json({ success: false, error: 'Registration not found' });
    }

    const { data: student } = await supabaseAdmin
      .from('students')
      .select('*')
      .eq('registration_id', reg.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    // 3. Validate internship approval & assigned Intern ID before issuing
    const eligibility = validateCertificateEligibility({
      registration: reg,
      student,
      mode: 'issue'
    });

    if (!eligibility.eligible) {
      return res.status(400).json({
        success: false,
        code: eligibility.code,
        error: eligibility.message
      });
    }

    const cleanProjectTitle = (
      projectTitle ||
      student?.selected_project ||
      `${reg.domain} Capstone Project`
    ).trim();

    if (!cleanProjectTitle) {
      return res.status(400).json({
        success: false,
        error: 'Project Title is required before approving and issuing the completion certificate.'
      });
    }

    const duration =
      reg.internship_duration ||
      student?.duration ||
      (reg.start_date && reg.end_date ? `${reg.start_date} to ${reg.end_date}` : '30 Days');

    // 4. Pre-validate dynamic text fitting so Admin sees any overflow warning before dispatch
    const preflight = await generateCertificatePdf({
      fullName: reg.full_name,
      internNumber: eligibility.internNumber,
      college: reg.college || 'Verified Institution',
      domain: reg.domain,
      mode: reg.mode || 'Online',
      internshipDuration: duration,
      startDate: reg.start_date || student?.start_date || null,
      endDate: reg.end_date || student?.end_date || null,
      projectTitle: cleanProjectTitle,
      issueDate: new Date(),
      registrationId: reg.id
    });

    if (preflight.warnings.length > 0 && !forceDespiteWarnings) {
      return res.status(422).json({
        success: false,
        code: 'TEXT_OVERFLOW_WARNING',
        error: 'Certificate content exceeds available space on the template.',
        warnings: preflight.warnings,
        layoutReport: preflight.layoutReport
      });
    }

    // 5. Update existing students row (existing columns ONLY: status & selected_project)
    if (student?.id) {
      await supabaseAdmin
        .from('students')
        .update({
          status: 'Completed',
          selected_project: cleanProjectTitle
        })
        .eq('id', student.id);
    }

    // 6. Enqueue Stage 4 CERTIFICATE_DISPATCH job (no PDF base64 or QR stored in DB!)
    //    outboxProcessor generates the exact PDF + QR dynamically during Resend dispatch.
    await supabaseAdmin
      .from('email_outbox')
      .delete()
      .eq('registration_id', reg.id)
      .eq('event_type', 'CERTIFICATE_DISPATCH');

    const payload = {
      fullName: reg.full_name,
      email: reg.email,
      college: reg.college || 'Verified Institution',
      domain: reg.domain,
      mode: reg.mode || 'Online',
      internNumber: eligibility.internNumber,
      internshipDuration: duration,
      startDate: reg.start_date || student?.start_date || null,
      endDate: reg.end_date || student?.end_date || null,
      projectTitle: cleanProjectTitle,
      certificateLink: preflight.verificationUrl
    };

    const { data: newJob, error: insertErr } = await supabaseAdmin
      .from('email_outbox')
      .insert({
        registration_id: reg.id,
        event_type: 'CERTIFICATE_DISPATCH',
        payload,
        status: 'pending'
      })
      .select('id')
      .single();

    if (insertErr) {
      return res.status(500).json({ success: false, error: insertErr.message });
    }

    // 7. Dispatch Stage 4 email immediately via Resend
    const dispatchResults = await processOutboxJobsInternal(5);

    return res.status(200).json({
      success: true,
      jobId: newJob?.id,
      certificateId: preflight.certificateId,
      internId: eligibility.internNumber,
      verificationUrl: preflight.verificationUrl,
      projectTitle: cleanProjectTitle,
      warnings: preflight.warnings,
      layoutReport: preflight.layoutReport,
      dispatchResults
    });
  } catch (err) {
    console.error('[issue-certificate] Error:', err);
    return res.status(500).json({ success: false, error: err.message || 'Failed to issue certificate' });
  }
}
