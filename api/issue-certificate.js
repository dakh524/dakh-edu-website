import { supabaseAdmin } from './_lib/supabaseServer.js';
import { processOutboxJobsInternal } from './_lib/outboxProcessor.js';
import { generateCertificatePdf } from './_lib/certificatePdfGenerator.js';
import {
  CERTIFICATE_TYPES,
  normalizeCertificateType,
  getCertificationLabel,
  hasInternshipEnded,
  validateCertificateEligibility,
  evaluateDualCertificateEligibility
} from './_lib/certificateUtils.js';
import {
  buildAuthCleanupDryRunPreview,
  executeSafeAuthCleanupForUser
} from './_lib/authCleanup.js';
import {
  auditStudentCredentials,
  recoverSingleStudentCredential,
  createManualStudentAdmin,
  clearLegacyPlaintextPasswordsAdmin
} from './_lib/studentCredentialService.js';
import {
  listGrowthPartners,
  approveGrowthPartner,
  suspendGrowthPartner,
  removeGrowthPartnerSafely,
  setPartnerTemporaryPasswordAdmin
} from './_lib/growthPartnerAuth.js';
import {
  creditCommissionForApprovedRegistration,
  reverseCommissionForRegistration,
  processPartnerWithdrawal,
  recordReferralAttribution,
  logGrowthAudit,
  getGrowthNetworkSettings,
  saveGrowthNetworkSettings,
  reviewCareerPromotion,
  assignPartnerToManager,
  loadAdminPartnerDetails,
  recordExternalPartnerPayment,
  updatePartnerDesignationAdmin
} from './_lib/growthHubEngine.js';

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

      // Mode: Read-only Dry-Run Preview of eligible completed intern Auth accounts
      if (queryMode === 'auth_cleanup_preview') {
        const previewData = await buildAuthCleanupDryRunPreview();
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({ success: true, ...previewData });
      }

      // Mode: Read-only Student Credential Synchronization Audit (modifies ZERO records)
      if (queryMode === 'student_credential_audit') {
        const auditData = await auditStudentCredentials();
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({ success: true, ...auditData });
      }

      // Mode: List Growth Partners stored in Supabase Auth & growth_partners table
      if (queryMode === 'growth_partners_list') {
        const partners = await listGrowthPartners();
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({ success: true, partners });
      }

      // Mode: Individual Partner Full Details (Profile, Performance, Network, Earnings, Payment History, Audit)
      if (queryMode === 'growth_partner_detail') {
        const detail = await loadAdminPartnerDetails(req.query.partnerId);
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(detail.statusCode).json({
          success: detail.ok,
          ...detail
        });
      }

      // Mode: Full Admin Growth Hub Overview (Partners, Associates, Referrals, Withdrawals, Claims, Campaigns)
      if (queryMode === 'growth_hub_admin_overview') {
        const partners = await listGrowthPartners();
        let attributions = [];
        let withdrawals = [];
        let claims = [];
        let campaigns = [];
        let promotions = [];
        let auditLogs = [];
        let networkSettings = await getGrowthNetworkSettings();
        let migrationRequired = false;

        try {
          const [aRes, wRes, cRes, campRes] = await Promise.all([
            supabaseAdmin
              .from('growth_referral_attributions')
              .select('*, registrations(full_name, email, domain, plan_price, status, created_at)')
              .order('created_at', { ascending: false })
              .limit(150),
            supabaseAdmin
              .from('growth_withdrawals')
              .select('*, growth_partners(full_name, email, partner_code, role)')
              .order('created_at', { ascending: false })
              .limit(100),
            supabaseAdmin
              .from('growth_referral_claims')
              .select('*, growth_partners(full_name, email, partner_code, role)')
              .order('created_at', { ascending: false })
              .limit(100),
            supabaseAdmin
              .from('growth_campaigns')
              .select('*')
              .order('created_at', { ascending: true })
          ]);
          if (aRes.error || wRes.error || campRes.error) {
            migrationRequired = true;
          } else {
            attributions = aRes.data || [];
            withdrawals = wRes.data || [];
            claims = cRes.data || [];
            campaigns = campRes.data || [];
          }
        } catch {
          migrationRequired = true;
        }

        // Load optional Growth Network tables (promotions + audit logs)
        try {
          const [pRes, audRes] = await Promise.all([
            supabaseAdmin
              .from('growth_promotion_requests')
              .select('*, growth_partners(full_name, email, partner_code, role, college)')
              .order('created_at', { ascending: false })
              .limit(100),
            supabaseAdmin
              .from('growth_audit_logs')
              .select('*')
              .order('created_at', { ascending: false })
              .limit(100)
          ]);
          if (!pRes.error) promotions = pRes.data || [];
          if (!audRes.error) auditLogs = audRes.data || [];
        } catch {
          // Non-fatal before network SQL migration
        }

        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({
          success: true,
          migrationRequired,
          partners,
          attributions,
          withdrawals,
          claims,
          campaigns,
          promotions,
          auditLogs,
          networkSettings
        });
      }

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
            studentStatus: student?.status || 'Active',
            isInternCompleted: student?.status === 'Completed' || reg.cert_email_status === 'sent',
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
    // POST: Auth Cleanup Actions (Dry-Run | Execute Selected | Retry Failed)
    // =========================================================================
    const rawBody = req.body || {};
    if (rawBody.action === 'auth_cleanup_dry_run') {
      const previewData = await buildAuthCleanupDryRunPreview();
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ success: true, ...previewData });
    }

    if (rawBody.action === 'auth_cleanup_execute') {
      res.setHeader('Content-Type', 'application/json');
      if (rawBody.confirmDryRunReviewed !== true) {
        return res.status(400).json({
          success: false,
          error: 'Safety check: Dry-run preview must be reviewed and confirmed before deleting any Auth account.'
        });
      }

      const targetIds = Array.isArray(rawBody.authUserIds)
        ? rawBody.authUserIds.filter(Boolean)
        : rawBody.authUserId
          ? [rawBody.authUserId]
          : [];

      if (targetIds.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Missing authUserId or authUserIds to clean up.'
        });
      }

      if (targetIds.length > 25) {
        return res.status(400).json({
          success: false,
          error: 'Safety batch limit: at most 25 reviewed accounts may be cleaned per request.'
        });
      }

      const results = [];
      for (const uid of targetIds) {
        const outcome = await executeSafeAuthCleanupForUser({
          authUserId: uid,
          triggeredBy: user.email || 'admin'
        });
        results.push({ authUserId: uid, ...outcome });
      }

      const deletedCount = results.filter((r) => r.status === 'deleted').length;
      const skippedCount = results.filter((r) => r.status === 'skipped').length;
      const failedCount = results.filter((r) => r.status === 'failed').length;

      return res.status(200).json({
        success: failedCount === 0,
        summary: { deletedCount, skippedCount, failedCount },
        results
      });
    }

    if (rawBody.action === 'auth_cleanup_retry') {
      res.setHeader('Content-Type', 'application/json');
      const targetUid = rawBody.authUserId;
      if (!targetUid) {
        return res.status(400).json({ success: false, error: 'Missing authUserId for retry.' });
      }

      const outcome = await executeSafeAuthCleanupForUser({
        authUserId: targetUid,
        triggeredBy: user.email || 'admin',
        existingLogId: rawBody.logId || null,
        previousAttempts: Number(rawBody.previousAttempts || 1)
      });

      return res.status(outcome.success ? 200 : 400).json(outcome);
    }

    // =========================================================================
    // POST: Growth Partner Admin Management (Approve | Suspend | Safe Remove)
    // =========================================================================
    if (rawBody.action === 'growth_partner_approve') {
      res.setHeader('Content-Type', 'application/json');
      const result = await approveGrowthPartner(rawBody.authUserId, user.email || 'admin');
      return res.status(result.statusCode).json({
        success: result.ok,
        message: result.message,
        error: result.error
      });
    }

    if (rawBody.action === 'growth_partner_suspend') {
      res.setHeader('Content-Type', 'application/json');
      const result = await suspendGrowthPartner(rawBody.authUserId, user.email || 'admin');
      return res.status(result.statusCode).json({
        success: result.ok,
        message: result.message,
        error: result.error
      });
    }

    if (rawBody.action === 'growth_partner_remove') {
      res.setHeader('Content-Type', 'application/json');
      const result = await removeGrowthPartnerSafely(rawBody.authUserId, user.email || 'admin');
      return res.status(result.statusCode).json({
        success: result.ok,
        authDeleted: result.authDeleted,
        message: result.message,
        error: result.error
      });
    }

    if (rawBody.action === 'growth_hub_withdrawal_process') {
      res.setHeader('Content-Type', 'application/json');
      const result = await processPartnerWithdrawal({
        withdrawalId: rawBody.withdrawalId,
        decision: rawBody.decision,
        upiReference: rawBody.upiReference,
        adminNote: rawBody.adminNote,
        actorEmail: user.email || 'admin'
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        message: result.message,
        error: result.error
      });
    }

    if (rawBody.action === 'growth_hub_campaign_save') {
      res.setHeader('Content-Type', 'application/json');
      const name = String(rawBody.name || '').trim();
      const programFee = Number(rawBody.programFee ?? 399);
      const directCommission = Number(rawBody.directCommission ?? 100);
      const associateCommission = Number(rawBody.associateCommission ?? 70);
      const teamCommission = Number(rawBody.teamCommission ?? 30);
      const status = ['Active', 'Paused', 'Archived'].includes(rawBody.status) ? rawBody.status : 'Active';
      const description = String(rawBody.description || '').trim();

      if (!name) return res.status(400).json({ success: false, error: 'Campaign name is required.' });
      if (directCommission > 100 || associateCommission + teamCommission > 100) {
        return res.status(400).json({
          success: false,
          error: 'Total commission cannot exceed ₹100 per eligible ₹399 registration.'
        });
      }

      const slug =
        String(rawBody.slug || '')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-') ||
        `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;

      const rowPayload = {
        name,
        slug,
        description,
        program_fee: programFee,
        direct_commission: directCommission,
        associate_commission: associateCommission,
        team_commission: teamCommission,
        status,
        created_by: user.email || 'admin',
        updated_at: new Date().toISOString()
      };

      const { data: saved, error: saveErr } = rawBody.id
        ? await supabaseAdmin.from('growth_campaigns').update(rowPayload).eq('id', rawBody.id).select('*').single()
        : await supabaseAdmin.from('growth_campaigns').insert(rowPayload).select('*').single();

      if (saveErr) return res.status(500).json({ success: false, error: saveErr.message });

      await logGrowthAudit(supabaseAdmin, {
        actorEmail: user.email || 'admin',
        action: rawBody.id ? 'CAMPAIGN_UPDATED' : 'CAMPAIGN_CREATED',
        targetType: 'campaign',
        targetId: saved.id,
        details: rowPayload
      });

      return res.status(200).json({ success: true, campaign: saved, message: `Saved campaign "${name}".` });
    }

    if (rawBody.action === 'growth_hub_commission_reverse') {
      res.setHeader('Content-Type', 'application/json');
      const result = await reverseCommissionForRegistration(
        rawBody.registrationId,
        rawBody.reason || 'Refunded or cancelled registration',
        user.email || 'admin'
      );
      return res.status(result.statusCode).json({
        success: result.ok,
        message: result.message,
        error: result.error
      });
    }

    if (rawBody.action === 'growth_hub_verify_commission') {
      res.setHeader('Content-Type', 'application/json');
      const result = await creditCommissionForApprovedRegistration(rawBody.registrationId, user.email || 'admin');
      return res.status(result.credited ? 200 : 400).json({
        success: result.credited,
        ...result,
        error: result.credited ? undefined : result.reason || result.error
      });
    }

    if (rawBody.action === 'growth_hub_claim_review') {
      res.setHeader('Content-Type', 'application/json');
      const { claimId, decision, adminNote = '' } = rawBody;
      if (!claimId || (decision !== 'Approved' && decision !== 'Rejected')) {
        return res.status(400).json({ success: false, error: 'Valid claimId and decision (Approved/Rejected) required.' });
      }

      const { data: claim } = await supabaseAdmin
        .from('growth_referral_claims')
        .select('*, growth_partners(partner_code, referral_code)')
        .eq('id', claimId)
        .maybeSingle();

      if (!claim) return res.status(404).json({ success: false, error: 'Claim not found.' });
      if (claim.status !== 'Pending') {
        return res.status(400).json({ success: false, error: `Claim is already ${claim.status}.` });
      }

      if (decision === 'Approved' && claim.registration_id) {
        const refCode = claim.growth_partners?.partner_code || claim.growth_partners?.referral_code;
        if (refCode) {
          await recordReferralAttribution({
            registrationId: claim.registration_id,
            referralCode: refCode,
            studentEmail: claim.student_email,
            studentPhone: claim.student_phone
          });
          await creditCommissionForApprovedRegistration(claim.registration_id, user.email || 'admin');
        }
      }

      await supabaseAdmin
        .from('growth_referral_claims')
        .update({
          status: decision,
          admin_note: String(adminNote || '').trim() || null,
          reviewed_by: user.email || 'admin',
          reviewed_at: new Date().toISOString()
        })
        .eq('id', claimId);

      await logGrowthAudit(supabaseAdmin, {
        actorEmail: user.email || 'admin',
        action: `CLAIM_${decision.toUpperCase()}`,
        targetType: 'claim',
        targetId: claimId,
        details: { studentEmail: claim.student_email, adminNote }
      });

      return res.status(200).json({
        success: true,
        message: `Missing referral claim ${decision.toLowerCase()}.`
      });
    }

    if (rawBody.action === 'growth_network_promotion_review') {
      res.setHeader('Content-Type', 'application/json');
      const result = await reviewCareerPromotion({
        requestId: rawBody.requestId,
        decision: rawBody.decision,
        adminNote: rawBody.adminNote,
        actorEmail: user.email || 'admin'
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        message: result.message,
        error: result.error
      });
    }

    if (rawBody.action === 'growth_hub_record_payment') {
      res.setHeader('Content-Type', 'application/json');
      const result = await recordExternalPartnerPayment({
        partnerId: rawBody.partnerId,
        amount: rawBody.amount,
        paymentMethod: rawBody.paymentMethod,
        utr: rawBody.utr,
        paymentDate: rawBody.paymentDate,
        proofUrl: rawBody.proofUrl,
        adminNote: rawBody.adminNote,
        withdrawalId: rawBody.withdrawalId || null,
        actorEmail: user.email || 'admin'
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        code: result.code,
        reconciled: result.reconciled,
        withdrawal: result.withdrawal,
        wallet: result.wallet,
        message: result.message,
        error: result.error
      });
    }

    if (rawBody.action === 'student_clear_legacy_plaintext') {
      res.setHeader('Content-Type', 'application/json');
      const result = await clearLegacyPlaintextPasswordsAdmin();
      return res.status(result.statusCode).json({
        success: result.ok,
        ...result
      });
    }

    if (rawBody.action === 'student_credential_recovery') {
      res.setHeader('Content-Type', 'application/json');
      const result = await recoverSingleStudentCredential({
        studentId: rawBody.studentId,
        recoveryMode: rawBody.recoveryMode || 'setup_link',
        customPassword: rawBody.customPassword || '',
        actorEmail: user.email || 'admin'
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        ...result
      });
    }

    if (rawBody.action === 'student_create_manual') {
      res.setHeader('Content-Type', 'application/json');
      const result = await createManualStudentAdmin({
        fullName: rawBody.fullName,
        email: rawBody.email,
        domain: rawBody.domain,
        duration: rawBody.duration,
        startDate: rawBody.startDate,
        endDate: rawBody.endDate,
        internNumber: rawBody.internNumber
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        ...result
      });
    }

    if (rawBody.action === 'growth_partner_set_temp_password') {
      res.setHeader('Content-Type', 'application/json');
      const result = await setPartnerTemporaryPasswordAdmin({
        authUserId: rawBody.authUserId,
        temporaryPassword: rawBody.temporaryPassword,
        actorEmail: user.email || 'admin'
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        temporaryPassword: result.temporaryPassword || null,
        email: result.email || null,
        message: result.message,
        error: result.error
      });
    }

    if (rawBody.action === 'growth_hub_update_designation') {
      res.setHeader('Content-Type', 'application/json');
      const result = await updatePartnerDesignationAdmin({
        partnerAuthId: rawBody.partnerAuthId,
        targetRole: rawBody.targetRole,
        actorEmail: user.email || 'admin'
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        role: result.role,
        message: result.message,
        error: result.error
      });
    }

    if (rawBody.action === 'growth_network_assign_manager') {
      res.setHeader('Content-Type', 'application/json');
      const result = await assignPartnerToManager({
        partnerDbId: rawBody.partnerDbId,
        managerDbId: rawBody.managerDbId || null,
        actorEmail: user.email || 'admin'
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        message: result.message,
        error: result.error
      });
    }

    if (rawBody.action === 'growth_network_settings_save') {
      res.setHeader('Content-Type', 'application/json');
      const result = await saveGrowthNetworkSettings(rawBody, user.email || 'admin');
      return res.status(result.statusCode).json({
        success: result.ok,
        settings: result.settings,
        message: result.message,
        error: result.error
      });
    }

    // =========================================================================
    // POST: Mark Completed | Cancel Schedule | Preview | Download | Schedule | Issue
    // =========================================================================
    const {
      action = 'issue',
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
      scheduleForCompletionDate = false,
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

    // -------------------------------------------------------------------------
    // Action 1: Admin Mark Intern Completed / Unmark Completed
    // -------------------------------------------------------------------------
    if (action === 'mark_completed' || action === 'unmark_completed') {
      res.setHeader('Content-Type', 'application/json');
      if (reg.status !== 'Approved') {
        return res.status(400).json({
          success: false,
          error: 'Only Approved registrations can be marked as Completed.'
        });
      }

      if (action === 'mark_completed') {
        const endCheck = hasInternshipEnded(reg.end_date || student?.end_date || null);
        if (endCheck.missingEndDate || !endCheck.ended) {
          return res.status(400).json({
            success: false,
            code: 'INTERNSHIP_NOT_ENDED',
            error: endCheck.missingEndDate
              ? 'Cannot mark Completed: internship end date is not set.'
              : `Intern can only be marked Completed on or after their internship end date (${endCheck.endYmd}).`
          });
        }
      }

      const nextStatus = action === 'mark_completed' ? 'Completed' : 'Active';

      if (student?.id) {
        const updateFields = { status: nextStatus };
        if (projectTitle && String(projectTitle).trim()) {
          updateFields.selected_project = String(projectTitle).trim();
        }
        const { error: stuErr } = await supabaseAdmin
          .from('students')
          .update(updateFields)
          .eq('id', student.id);
        if (stuErr) {
          return res.status(500).json({ success: false, error: stuErr.message });
        }
      } else {
        // Check if student exists by email/intern_number before inserting
        let matchedStudent = null;
        if (reg.email) {
          const { data: byEmail } = await supabaseAdmin
            .from('students')
            .select('id')
            .ilike('email', reg.email.trim())
            .limit(1)
            .maybeSingle();
          if (byEmail) matchedStudent = byEmail;
        }

        if (matchedStudent?.id) {
          const { error: stuErr } = await supabaseAdmin
            .from('students')
            .update({
              registration_id: reg.id,
              status: nextStatus,
              ...(projectTitle && String(projectTitle).trim() ? { selected_project: String(projectTitle).trim() } : {})
            })
            .eq('id', matchedStudent.id);
          if (stuErr) {
            return res.status(500).json({ success: false, error: stuErr.message });
          }
        } else if (action === 'mark_completed') {
          const { error: insErr } = await supabaseAdmin.from('students').insert([{
            registration_id: reg.id,
            full_name: reg.full_name || 'Student',
            email: reg.email,
            intern_number: reg.intern_number || null,
            domain: reg.domain || 'Internship',
            duration: reg.internship_duration || '30 Days',
            start_date: reg.start_date || null,
            end_date: reg.end_date || null,
            selected_project: projectTitle && String(projectTitle).trim() ? String(projectTitle).trim() : null,
            status: 'Completed'
          }]);
          if (insErr) {
            return res.status(500).json({ success: false, error: insErr.message });
          }
        }
      }

      return res.status(200).json({
        success: true,
        completed: nextStatus === 'Completed',
        studentStatus: nextStatus,
        message:
          nextStatus === 'Completed'
            ? `${reg.full_name} has been marked as Completed.`
            : `${reg.full_name} has been moved back to Active.`
      });
    }

    // -------------------------------------------------------------------------
    // Action 2: Cancel a Scheduled-for-Completion-Date Certificate
    // -------------------------------------------------------------------------
    if (action === 'cancel_scheduled_certificate') {
      res.setHeader('Content-Type', 'application/json');
      await supabaseAdmin
        .from('email_outbox')
        .delete()
        .eq('registration_id', reg.id)
        .eq('event_type', 'CERTIFICATE_DISPATCH')
        .eq('status', 'scheduled');

      if (reg.cert_email_status === 'scheduled') {
        await supabaseAdmin
          .from('registrations')
          .update({ cert_email_status: 'pending' })
          .eq('id', reg.id);
      }

      return res.status(200).json({
        success: true,
        cancelled: true,
        message: 'Scheduled certificate delivery has been cancelled.'
      });
    }

    const requestedType = normalizeCertificateType(rawCertType);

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

    // Allow scheduling before end date ONLY for explicit `scheduleForCompletionDate: true` or Admin-only `preview: true`
    const allowEarlyScheduleCheck = Boolean(scheduleForCompletionDate) || (Boolean(preview) && !downloadOnly);

    // STRICT BACKEND ELIGIBILITY ENFORCEMENT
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
      overrideEndDate: effectiveEndDate,
      allowScheduleBeforeEndDate: allowEarlyScheduleCheck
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

    // When scheduling for the completion date, default Issue Date to the intern's completion/end date
    const effectiveIssueDate = dualEligibility.shouldSchedule
      ? (issueDate && String(issueDate).trim() >= (dualEligibility.endDateYmd || '') ? issueDate : (dualEligibility.endDateYmd || effectiveEndDate || new Date()))
      : (issueDate || reg.cert_email_sent_at || new Date());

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

    const isSchedulingEarly = Boolean(dualEligibility.shouldSchedule);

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
        cert_email_sent_at: issueIso,
        ...(isSchedulingEarly ? { cert_email_status: 'scheduled' } : {})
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
    } else if (requestedType === CERTIFICATE_TYPES.COMPLETION) {
      // Ensure completed student status is recorded even if student row wasn't created yet
      await supabaseAdmin.from('students').insert([{
        registration_id: reg.id,
        full_name: effectiveFullName || 'Student',
        email: reg.email,
        intern_number: effectiveInternNumber || null,
        domain: effectiveDomain || 'Internship',
        duration: effectiveDuration,
        start_date: effectiveStartDate,
        end_date: effectiveEndDate,
        selected_project: effectiveProjectTitle,
        status: 'Completed'
      }]).catch(() => {});
    }

    // Replace active CERTIFICATE_DISPATCH outbox record cleanly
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
      certificateLink: generated.verificationUrl,
      ...(isSchedulingEarly
        ? {
            scheduledForYmd: dualEligibility.endDateYmd,
            scheduledBy: user.email,
            scheduledAt: new Date().toISOString()
          }
        : {})
    };

    const { data: newJob, error: insertErr } = await supabaseAdmin
      .from('email_outbox')
      .insert({
        registration_id: reg.id,
        event_type: 'CERTIFICATE_DISPATCH',
        payload,
        status: isSchedulingEarly ? 'scheduled' : 'pending'
      })
      .select('id')
      .single();

    if (insertErr) {
      return res.status(500).json({ success: false, error: insertErr.message });
    }

    // If scheduled for the intern's completion date, DO NOT dispatch early — Vercel daily cron
    // (/api/process-email-outbox) will automatically generate & email it on the completion date!
    if (isSchedulingEarly) {
      return res.status(200).json({
        success: true,
        scheduled: true,
        scheduledForYmd: dualEligibility.endDateYmd,
        jobId: newJob?.id,
        certificateId: generated.certificateId,
        certificateType: requestedType,
        certificationLabel: getCertificationLabel(requestedType),
        internId: effectiveInternNumber,
        issueDate: generated.issueDate,
        projectTitle: requestedType === CERTIFICATE_TYPES.COMPLETION ? effectiveProjectTitle : null,
        warnings: generated.warnings,
        message: `Project approved! Official certificate is scheduled to be shared automatically on ${dualEligibility.endDateYmd}.`
      });
    }

    const dispatchResults = await processOutboxJobsInternal(5);

    return res.status(200).json({
      success: true,
      scheduled: false,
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
