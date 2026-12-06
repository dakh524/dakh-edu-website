import { supabaseAdmin } from './_lib/supabaseServer.js';
import { processOutboxJobsInternal } from './_lib/outboxProcessor.js';
import { generateCertificatePdf } from './_lib/certificatePdfGenerator.js';
import {
  CERTIFICATE_TYPES,
  normalizeCertificateType,
  getCertificationLabel,
  validateCertificateEligibility,
  evaluateDualCertificateEligibility
} from './_lib/certificateUtils.js';

async function loadInternEvidence(regId, student) {
  let approvedSubmissionsCount = 0;
  let completedModulesCount = 0;

  if (student?.id) {
    try {
      const [{ count: subCount }, { count: progCount }] = await Promise.all([
        supabaseAdmin
          .from('lms_submissions')
          .select('id', { count: 'exact', head: true })
          .eq('student_id', student.id)
          .eq('status', 'Approved'),
        supabaseAdmin
          .from('lms_student_progress')
          .select('id', { count: 'exact', head: true })
          .eq('student_id', student.id)
          .eq('is_completed', true)
      ]);
      approvedSubmissionsCount = subCount || 0;
      completedModulesCount = progCount || 0;
    } catch (e) {
      console.warn('[issue-certificate] Evidence lookup warning:', e.message);
    }
  }

  const { data: existingCertOutbox } = await supabaseAdmin
    .from('email_outbox')
    .select('id, payload, status, processed_at, created_at')
    .eq('registration_id', regId)
    .eq('event_type', 'CERTIFICATE_DISPATCH')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return {
    approvedSubmissionsCount,
    completedModulesCount,
    existingCertOutbox: existingCertOutbox || null
  };
}

/**
 * GET /api/issue-certificate?id=<registrationId>&mode=eligibility
 *   Returns backend-evaluated certificate eligibility, recommendation, and upgrade status.
 *
 * GET /api/issue-certificate?id=<registrationId>
 *   Admin-only on-demand 2-page Certificate PDF download (preserves issued certificate type).
 *
 * POST /api/issue-certificate
 *   Admin-only endpoint supporting both Template A ('completion') and Template B ('participation'):
 *     - Enforces backend eligibility (internship end date reached, project approval for completion,
 *       verified training participation for participation, no downgrade from completion).
 *     - Supports upgrading an existing 'participation' certificate to 'completion' while marking
 *       the previous participation credential as superseded.
 *     - Supports preview: true, downloadOnly: true, and full Stage 4 issuance + Resend dispatch.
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
        error: 'Forbidden: Only Administrators can issue, preview, or download certificates.'
      });
    }

    // =========================================================================
    // GET: Eligibility Check OR On-Demand PDF Download
    // =========================================================================
    if (req.method === 'GET') {
      const regId = req.query?.id;
      const queryMode = (req.query?.mode || '').trim().toLowerCase();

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

      const { approvedSubmissionsCount, completedModulesCount, existingCertOutbox } =
        await loadInternEvidence(reg.id, student);

      // Mode: Eligibility Inspection for Admin Dashboard Modal
      if (queryMode === 'eligibility') {
        const evalResult = evaluateDualCertificateEligibility({
          registration: reg,
          student,
          approvedSubmissionsCount,
          completedModulesCount,
          existingCertOutbox
        });

        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({
          success: true,
          eligibility: {
            ...evalResult,
            approvedSubmissionsCount,
            completedModulesCount,
            studentProgress: student?.progress_percentage || 0,
            studentProjectTitle:
              student?.selected_project ||
              existingCertOutbox?.payload?.projectTitle ||
              '',
            existingIssueDate:
              existingCertOutbox?.payload?.issueDate ||
              reg.cert_email_sent_at ||
              null,
            previousSuperseded: existingCertOutbox?.payload?.previousSuperseded || null
          }
        });
      }

      // Mode: On-Demand PDF Download for already-issued certificate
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

      const activeCertType = normalizeCertificateType(
        req.query?.certificateType || existingCertOutbox?.payload?.certificateType || CERTIFICATE_TYPES.COMPLETION
      );
      const overrideProjectTitle = (req.query?.projectTitle || '').trim();
      const overrideIssueDate = (req.query?.issueDate || '').trim();

      const resolvedProjectTitle =
        overrideProjectTitle ||
        student?.selected_project ||
        existingCertOutbox?.payload?.projectTitle ||
        `${reg.domain} Capstone Project`;

      const duration =
        reg.internship_duration ||
        student?.duration ||
        (reg.start_date && reg.end_date ? `${reg.start_date} to ${reg.end_date}` : '30 Days');

      const issueDate =
        overrideIssueDate ||
        existingCertOutbox?.payload?.issueDate ||
        reg.cert_email_sent_at ||
        existingCertOutbox?.processed_at ||
        new Date();

      const result = await generateCertificatePdf({
        certificateType: activeCertType,
        fullName: reg.full_name,
        internNumber: eligibility.internNumber,
        college: reg.college || 'Verified Institution',
        domain: reg.domain,
        mode: reg.mode || 'Online',
        internshipDuration: duration,
        startDate: reg.start_date || student?.start_date || null,
        endDate: reg.end_date || student?.end_date || null,
        projectTitle: activeCertType === CERTIFICATE_TYPES.COMPLETION ? resolvedProjectTitle : '',
        issueDate,
        registrationId: reg.id
      });

      const safeName = (reg.full_name || 'Intern').replace(/[^a-zA-Z0-9]/g, '_');
      const filePrefix =
        activeCertType === CERTIFICATE_TYPES.PARTICIPATION
          ? 'DAKH_Training_Participation_Certificate'
          : 'DAKH_Internship_Certificate';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename="${filePrefix}_${safeName}.pdf"`);
      res.setHeader('X-Certificate-ID', result.certificateId);
      res.setHeader('X-Certificate-Type', result.certificateType);
      res.setHeader('Cache-Control', 'no-store');
      if (result.warnings.length > 0) {
        res.setHeader('X-Certificate-Warnings', encodeURIComponent(JSON.stringify(result.warnings)));
      }
      return res.status(200).send(result.pdfBuffer);
    }

    // =========================================================================
    // POST: Live Preview / Custom Download / Issue or Upgrade Certificate
    // =========================================================================
    const {
      registrationId,
      certificateType: rawCertType = CERTIFICATE_TYPES.COMPLETION,
      fullName,
      internNumber,
      college,
      domain,
      mode,
      internshipDuration,
      startDate,
      endDate,
      projectTitle,
      projectApproved = false,
      trainingVerified = false,
      issueDate,
      preview = false,
      downloadOnly = false,
      forceDespiteWarnings = false
    } = req.body || {};

    if (!registrationId) {
      res.setHeader('Content-Type', 'application/json');
      return res.status(400).json({ success: false, error: 'Missing registrationId' });
    }

    const requestedType = normalizeCertificateType(rawCertType);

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

    const { approvedSubmissionsCount, completedModulesCount, existingCertOutbox } =
      await loadInternEvidence(reg.id, student);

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
      existingCertOutbox?.payload?.projectTitle ??
      ''
    ).trim();
    const effectiveIssueDate = issueDate || reg.cert_email_sent_at || new Date();

    // STRICT BACKEND ELIGIBILITY ENFORCEMENT (Blocks generation before internship end date,
    // enforces project approval for Completion, and enforces training verification for Participation!)
    const dualEligibility = evaluateDualCertificateEligibility({
      registration: { ...reg, intern_number: effectiveInternNumber, end_date: effectiveEndDate },
      student,
      approvedSubmissionsCount,
      completedModulesCount,
      existingCertOutbox,
      requestedType,
      projectApproved: Boolean(projectApproved),
      projectTitle: effectiveProjectTitle,
      trainingVerified: Boolean(trainingVerified),
      overrideEndDate: effectiveEndDate
    });

    if (!dualEligibility.eligible) {
      res.setHeader('Content-Type', 'application/json');
      return res.status(400).json({
        success: false,
        code: dualEligibility.code,
        error: dualEligibility.message,
        eligibility: dualEligibility
      });
    }

    // Generate the exact 2-page PDF with Admin's edited fields, selected template, & Issue Date
    const generated = await generateCertificatePdf({
      certificateType: requestedType,
      fullName: effectiveFullName,
      internNumber: effectiveInternNumber,
      college: effectiveCollege,
      domain: effectiveDomain,
      mode: effectiveMode,
      internshipDuration: effectiveDuration,
      startDate: effectiveStartDate,
      endDate: effectiveEndDate,
      projectTitle: requestedType === CERTIFICATE_TYPES.COMPLETION ? effectiveProjectTitle : '',
      issueDate: effectiveIssueDate,
      registrationId: reg.id
    });

    // Live PDF Preview OR Immediate Custom Download (no DB mutation, no email)
    if (preview || downloadOnly) {
      const safeName = (effectiveFullName || 'Intern').replace(/[^a-zA-Z0-9]/g, '_');
      const filePrefix =
        requestedType === CERTIFICATE_TYPES.PARTICIPATION
          ? 'DAKH_Training_Participation_Certificate'
          : 'DAKH_Internship_Certificate';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${preview ? 'inline' : 'attachment'}; filename="${filePrefix}_${safeName}.pdf"`);
      res.setHeader('X-Certificate-ID', generated.certificateId);
      res.setHeader('X-Certificate-Type', generated.certificateType);
      res.setHeader('Cache-Control', 'no-store');
      if (generated.warnings.length > 0) {
        res.setHeader('X-Certificate-Warnings', encodeURIComponent(JSON.stringify(generated.warnings)));
      }
      return res.status(200).send(generated.pdfBuffer);
    }

    res.setHeader('Content-Type', 'application/json');

    if (generated.warnings.length > 0 && !forceDespiteWarnings) {
      return res.status(422).json({
        success: false,
        code: 'TEXT_OVERFLOW_WARNING',
        error: 'Certificate content exceeds available space on the template.',
        warnings: generated.warnings,
        layoutReport: generated.layoutReport
      });
    }

    const issueIso = (() => {
      const d = new Date(effectiveIssueDate);
      return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
    })();

    // Track superseding record when upgrading Participation -> Completion (zero duplicate active credentials!)
    const isUpgrade = Boolean(dualEligibility.isUpgrade);
    const previousSuperseded = isUpgrade
      ? {
          certificateType: CERTIFICATE_TYPES.PARTICIPATION,
          certificationLabel: getCertificationLabel(CERTIFICATE_TYPES.PARTICIPATION),
          supersededAt: new Date().toISOString(),
          previousIssueDate: existingCertOutbox?.payload?.issueDate || reg.cert_email_sent_at || null
        }
      : (existingCertOutbox?.payload?.previousSuperseded || null);

    // Persist edited details back to existing registrations & students columns (no schema changes!)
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
      const studentUpdate = {
        full_name: effectiveFullName,
        intern_number: effectiveInternNumber,
        domain: effectiveDomain,
        duration: effectiveDuration,
        start_date: effectiveStartDate,
        end_date: effectiveEndDate
      };
      if (requestedType === CERTIFICATE_TYPES.COMPLETION) {
        studentUpdate.status = 'Completed';
        studentUpdate.selected_project = effectiveProjectTitle;
      }
      await supabaseAdmin
        .from('students')
        .update(studentUpdate)
        .eq('id', student.id);
    }

    // Replace active CERTIFICATE_DISPATCH outbox record cleanly (marks previous participation cert as superseded when upgraded)
    await supabaseAdmin
      .from('email_outbox')
      .delete()
      .eq('registration_id', reg.id)
      .eq('event_type', 'CERTIFICATE_DISPATCH');

    const payload = {
      certificateType: requestedType,
      certificationLabel: getCertificationLabel(requestedType),
      fullName: effectiveFullName,
      email: reg.email,
      college: effectiveCollege,
      domain: effectiveDomain,
      mode: effectiveMode,
      internNumber: effectiveInternNumber,
      internshipDuration: effectiveDuration,
      startDate: effectiveStartDate,
      endDate: effectiveEndDate,
      projectTitle: requestedType === CERTIFICATE_TYPES.COMPLETION ? effectiveProjectTitle : null,
      projectApproved: requestedType === CERTIFICATE_TYPES.COMPLETION,
      trainingVerified: true,
      upgradedFromParticipation: isUpgrade || Boolean(previousSuperseded),
      previousSuperseded,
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
      certificateType: requestedType,
      certificationLabel: getCertificationLabel(requestedType),
      upgradedFromParticipation: isUpgrade,
      previousSuperseded,
      internId: effectiveInternNumber,
      issueDate: generated.issueDate,
      verificationUrl: generated.verificationUrl,
      projectTitle: requestedType === CERTIFICATE_TYPES.COMPLETION ? effectiveProjectTitle : null,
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
