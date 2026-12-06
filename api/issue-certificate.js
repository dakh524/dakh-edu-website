import { supabaseAdmin } from './_lib/supabaseServer.js';
import { processOutboxJobsInternal } from './_lib/outboxProcessor.js';
import { generateCertificatePdf } from './_lib/certificatePdfGenerator.js';
import { validateCertificateEligibility } from './_lib/certificateUtils.js';

/**
 * GET /api/issue-certificate?id=<registrationId>
 *   Admin-only on-demand 2-page Certificate PDF download.
 *
 * POST /api/issue-certificate
 *   Admin-only endpoint supporting:
 *     - preview: true      -> Live 2-page PDF preview (inline) with Admin's custom fields & Issue Date (no DB writes, no email)
 *     - downloadOnly: true -> Download custom-edited 2-page PDF immediately (no email)
 *     - default            -> Save any edited fields (including custom Issue Date), mark student Completed,
 *                             and dispatch Stage 4 Email (CERTIFICATE_DISPATCH) with the exact 2-page PDF + signed QR!
 */
export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.setHeader('Content-Type', 'application/json');
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  // 1. Strict Admin Authentication
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.setHeader('Content-Type', 'application/json');
    return res.status(401).json({ success: false, error: 'Unauthorized: Missing authorization header' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(token);
    if (authErr || !user) {
      res.setHeader('Content-Type', 'application/json');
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
      res.setHeader('Content-Type', 'application/json');
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Only Administrators can issue, preview, or download completion certificates.'
      });
    }

    // =========================================================================
    // GET: Admin-only on-demand Official 2-Page Certificate PDF Download
    // =========================================================================
    if (req.method === 'GET') {
      const regId = req.query?.id;
      const overrideProjectTitle = (req.query?.projectTitle || '').trim();
      const overrideIssueDate = (req.query?.issueDate || '').trim();
      if (!regId) {
        res.setHeader('Content-Type', 'application/json');
        return res.status(400).json({ error: 'Missing registration id parameter' });
      }

      const { data: reg, error: regErr } = await supabaseAdmin
        .from('registrations')
        .select('*')
        .eq('id', regId)
        .maybeSingle();

      if (regErr || !reg) {
        res.setHeader('Content-Type', 'application/json');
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

      const eligibility = validateCertificateEligibility({
        registration: reg,
        student,
        legacyCert,
        mode: 'verify'
      });

      if (!eligibility.eligible) {
        res.setHeader('Content-Type', 'application/json');
        return res.status(400).json({ error: eligibility.message, code: eligibility.code });
      }

      const { data: certOutbox } = await supabaseAdmin
        .from('email_outbox')
        .select('payload, processed_at')
        .eq('registration_id', reg.id)
        .eq('event_type', 'CERTIFICATE_DISPATCH')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const resolvedProjectTitle =
        overrideProjectTitle ||
        student?.selected_project ||
        certOutbox?.payload?.projectTitle ||
        `${reg.domain} Capstone Project`;

      const duration =
        reg.internship_duration ||
        student?.duration ||
        (reg.start_date && reg.end_date ? `${reg.start_date} to ${reg.end_date}` : '30 Days');

      const issueDate =
        overrideIssueDate ||
        certOutbox?.payload?.issueDate ||
        reg.cert_email_sent_at ||
        certOutbox?.processed_at ||
        new Date();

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
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename="DAKH_Certificate_${safeName}.pdf"`);
      res.setHeader('X-Certificate-ID', result.certificateId);
      res.setHeader('Cache-Control', 'no-store');
      if (result.warnings.length > 0) {
        res.setHeader('X-Certificate-Warnings', encodeURIComponent(JSON.stringify(result.warnings)));
      }
      return res.status(200).send(result.pdfBuffer);
    }

    // =========================================================================
    // POST: Live Preview / Custom Download / Approve & Issue Certificate
    // =========================================================================
    const {
      registrationId,
      fullName,
      internNumber,
      college,
      domain,
      mode,
      internshipDuration,
      startDate,
      endDate,
      projectTitle,
      issueDate,
      preview = false,
      downloadOnly = false,
      forceDespiteWarnings = false
    } = req.body || {};

    if (!registrationId) {
      res.setHeader('Content-Type', 'application/json');
      return res.status(400).json({ success: false, error: 'Missing registrationId' });
    }

    const { data: reg, error: regErr } = await supabaseAdmin
      .from('registrations')
      .select('*')
      .eq('id', registrationId)
      .maybeSingle();

    if (regErr || !reg) {
      res.setHeader('Content-Type', 'application/json');
      return res.status(404).json({ success: false, error: 'Registration not found' });
    }

    const { data: student } = await supabaseAdmin
      .from('students')
      .select('*')
      .eq('registration_id', reg.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const effectiveInternNumber = (internNumber ?? reg.intern_number ?? student?.intern_number ?? '').trim();
    const effectiveFullName = (fullName ?? reg.full_name ?? '').trim();
    const effectiveCollege = (college ?? reg.college ?? 'Verified Institution').trim();
    const effectiveDomain = (domain ?? reg.domain ?? '').trim();
    const effectiveMode = (mode ?? reg.mode ?? 'Online').trim();
    const effectiveStartDate = startDate !== undefined ? (startDate || null) : (reg.start_date || student?.start_date || null);
    const effectiveEndDate = endDate !== undefined ? (endDate || null) : (reg.end_date || student?.end_date || null);
    const effectiveDuration = (
      internshipDuration ??
      reg.internship_duration ??
      student?.duration ??
      (effectiveStartDate && effectiveEndDate ? `${effectiveStartDate} to ${effectiveEndDate}` : '30 Days')
    ).trim();
    const effectiveProjectTitle = (
      projectTitle ??
      student?.selected_project ??
      `${effectiveDomain || 'Internship'} Capstone Project`
    ).trim();
    const effectiveIssueDate = issueDate || reg.cert_email_sent_at || new Date();

    if (!effectiveInternNumber) {
      res.setHeader('Content-Type', 'application/json');
      return res.status(400).json({
        success: false,
        error: 'An official Intern ID is required to preview or issue the certificate.'
      });
    }

    // Generate the exact 2-page PDF with Admin's edited fields & Issue Date
    const generated = await generateCertificatePdf({
      fullName: effectiveFullName,
      internNumber: effectiveInternNumber,
      college: effectiveCollege,
      domain: effectiveDomain,
      mode: effectiveMode,
      internshipDuration: effectiveDuration,
      startDate: effectiveStartDate,
      endDate: effectiveEndDate,
      projectTitle: effectiveProjectTitle,
      issueDate: effectiveIssueDate,
      registrationId: reg.id
    });

    // Live PDF Preview OR Immediate Custom Download (no DB mutation, no email)
    if (preview || downloadOnly) {
      const safeName = (effectiveFullName || 'Intern').replace(/[^a-zA-Z0-9]/g, '_');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${preview ? 'inline' : 'attachment'}; filename="DAKH_Certificate_${safeName}.pdf"`);
      res.setHeader('X-Certificate-ID', generated.certificateId);
      res.setHeader('Cache-Control', 'no-store');
      if (generated.warnings.length > 0) {
        res.setHeader('X-Certificate-Warnings', encodeURIComponent(JSON.stringify(generated.warnings)));
      }
      return res.status(200).send(generated.pdfBuffer);
    }

    res.setHeader('Content-Type', 'application/json');

    // Validate registration approval before official issuance
    const eligibility = validateCertificateEligibility({
      registration: { ...reg, intern_number: effectiveInternNumber },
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

    if (!effectiveProjectTitle) {
      return res.status(400).json({
        success: false,
        error: 'Project Title is required before approving and issuing the completion certificate.'
      });
    }

    if (generated.warnings.length > 0 && !forceDespiteWarnings) {
      return res.status(422).json({
        success: false,
        code: 'TEXT_OVERFLOW_WARNING',
        error: 'Certificate content exceeds available space on the template.',
        warnings: generated.warnings,
        layoutReport: generated.layoutReport
      });
    }

    // Persist Admin's edited fields cleanly back to existing registrations & students columns
    const issueIso = (() => {
      const d = new Date(effectiveIssueDate);
      return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
    })();

    await supabaseAdmin
      .from('registrations')
      .update({
        full_name: effectiveFullName,
        intern_number: effectiveInternNumber,
        college: effectiveCollege,
        domain: effectiveDomain,
        internship_duration: effectiveDuration,
        start_date: effectiveStartDate,
        end_date: effectiveEndDate,
        cert_email_sent_at: issueIso
      })
      .eq('id', reg.id);

    if (student?.id) {
      await supabaseAdmin
        .from('students')
        .update({
          full_name: effectiveFullName,
          intern_number: effectiveInternNumber,
          domain: effectiveDomain,
          duration: effectiveDuration,
          start_date: effectiveStartDate,
          end_date: effectiveEndDate,
          status: 'Completed',
          selected_project: effectiveProjectTitle
        })
        .eq('id', student.id);
    }

    // Enqueue Stage 4 CERTIFICATE_DISPATCH job (no PDF/QR stored in Supabase; generated dynamically)
    await supabaseAdmin
      .from('email_outbox')
      .delete()
      .eq('registration_id', reg.id)
      .eq('event_type', 'CERTIFICATE_DISPATCH');

    const payload = {
      fullName: effectiveFullName,
      email: reg.email,
      college: effectiveCollege,
      domain: effectiveDomain,
      mode: effectiveMode,
      internNumber: effectiveInternNumber,
      internshipDuration: effectiveDuration,
      startDate: effectiveStartDate,
      endDate: effectiveEndDate,
      projectTitle: effectiveProjectTitle,
      issueDate: issueIso,
      certificateLink: generated.verificationUrl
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

    const dispatchResults = await processOutboxJobsInternal(5);

    return res.status(200).json({
      success: true,
      jobId: newJob?.id,
      certificateId: generated.certificateId,
      internId: effectiveInternNumber,
      issueDate: generated.issueDate,
      verificationUrl: generated.verificationUrl,
      projectTitle: effectiveProjectTitle,
      warnings: generated.warnings,
      layoutReport: generated.layoutReport,
      dispatchResults
    });
  } catch (err) {
    console.error('[issue-certificate] Error:', err);
    res.setHeader('Content-Type', 'application/json');
    return res.status(500).json({ success: false, error: err.message || 'Failed to process certificate request' });
  }
}
