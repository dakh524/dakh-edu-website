import { supabaseAdmin, createSupabaseAuthClient } from './_lib/supabaseServer.js';
import {
  checkRateLimit,
  getClientIp,
  constantTimeEqual
} from './_lib/securityUtils.js';
import {
  registerGrowthPartner,
  verifyGrowthPartnerSession,
  verifyWorkspaceAdminSession,
  verifyWorkspaceSession,
  changePartnerOwnPassword
} from './_lib/growthPartnerAuth.js';
import {
  ensurePartnerDbRow,
  loadGrowthHubDashboard,
  requestPartnerWithdrawal,
  submitMissingReferralClaim,
  requestCareerPromotion
} from './_lib/growthHubEngine.js';
import {
  countVerifiedPaidReferralsForMember,
  getOrAutoIssueAchievementCertificate,
  markAchievementCelebrationSeen,
  ACHIEVEMENT_THRESHOLD
} from './_lib/growthAchievementService.js';
import { generateAchievementCertificatePdf } from './_lib/achievementCertificateGenerator.js';

function buildInternNumberCandidates(rawId) {
  const clean = String(rawId || '').trim();
  if (!clean) return [];
  const set = new Set([clean]);
  const m = clean.match(/^(.*\/)(\d+)$/);
  if (m) {
    const [, prefix, digits] = m;
    const num = Number(digits);
    if (Number.isFinite(num)) {
      set.add(`${prefix}${num}`);
      set.add(`${prefix}${String(num).padStart(3, '0')}`);
      set.add(`${prefix}${String(num).padStart(4, '0')}`);
    }
  }
  return Array.from(set);
}

async function resolveStudentForLogin(cleanId) {
  const selectCols = 'id, auth_id, registration_id, full_name, email, intern_number, domain, status, end_date, password, created_at';

  if (cleanId.includes('@')) {
    const { data: rows } = await supabaseAdmin
      .from('students')
      .select(selectCols)
      .ilike('email', cleanId.toLowerCase())
      .order('created_at', { ascending: false })
      .limit(5);
    const list = rows || [];
    const active = list.find((r) => r.status === 'Active') || list[0] || null;
    if (active) return { student: active, fallbackReg: null };

    // Fallback: check Approved registration by email
    const { data: reg } = await supabaseAdmin
      .from('registrations')
      .select('id, full_name, email, intern_number, domain, internship_duration, start_date, end_date, status')
      .ilike('email', cleanId.toLowerCase())
      .eq('status', 'Approved')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    return { student: null, fallbackReg: reg || null };
  }

  const candidates = buildInternNumberCandidates(cleanId);

  // 1. Direct lookup in students table across candidate formats
  for (const cand of candidates) {
    const { data: rows } = await supabaseAdmin
      .from('students')
      .select(selectCols)
      .ilike('intern_number', cand)
      .order('created_at', { ascending: false })
      .limit(5);
    const list = rows || [];
    if (list.length > 0) {
      return { student: list.find((r) => r.status === 'Active') || list[0], fallbackReg: null };
    }
  }

  // 2. Fallback: locate registration by intern_number (handles un-synced students.intern_number)
  for (const cand of candidates) {
    const { data: reg } = await supabaseAdmin
      .from('registrations')
      .select('id, full_name, email, intern_number, domain, internship_duration, start_date, end_date, status')
      .ilike('intern_number', cand)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (reg) {
      // Find linked student row by registration_id or email
      const { data: byReg } = await supabaseAdmin
        .from('students')
        .select(selectCols)
        .eq('registration_id', reg.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (byReg) return { student: byReg, fallbackReg: reg };

      if (reg.email) {
        const { data: byEmailRows } = await supabaseAdmin
          .from('students')
          .select(selectCols)
          .ilike('email', reg.email.trim().toLowerCase())
          .order('created_at', { ascending: false })
          .limit(5);
        const list = byEmailRows || [];
        if (list.length > 0) {
          return { student: list.find((r) => r.status === 'Active') || list[0], fallbackReg: reg };
        }
      }
      return { student: null, fallbackReg: reg.status === 'Approved' ? reg : null };
    }
  }

  return { student: null, fallbackReg: null };
}

async function handleStudentLogin(req, res) {
  const { identifier = '', password = '' } = req.body || {};
  const cleanId = typeof identifier === 'string' ? identifier.trim() : '';
  const cleanPassword = typeof password === 'string' ? password.trim() : '';

  if (!cleanId || !cleanPassword) {
    return res.status(400).json({ error: 'Please enter both Login ID / Email and Password.' });
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(`student-login:${ip}:${cleanId.toLowerCase()}`, 10, 60_000);
  if (!rl.allowed) {
    return res.status(429).json({
      error: `Too many login attempts. Please wait ${rl.retryAfterSec} seconds and try again.`
    });
  }

  try {
    // 1. Resolve student record server-side (supports Intern ID with padding variants, registrations fallback, or Email)
    const { student: resolvedStudent, fallbackReg } = await resolveStudentForLogin(cleanId);
    let studentMatch = resolvedStudent;
    const loginEmail = (studentMatch?.email || fallbackReg?.email || '').trim().toLowerCase();

    if (!loginEmail) {
      return res.status(401).json({ error: 'Invalid Login ID / Email or Password.' });
    }

    if (studentMatch?.status === 'Suspended') {
      return res.status(403).json({
        error: 'Your internship access has been revoked or expired. Please contact support.'
      });
    }

    if (studentMatch?.status === 'Completed' && !studentMatch.auth_id) {
      return res.status(403).json({
        error: 'Your internship is completed and portal access has been archived. You can download and verify your certificate anytime on the Internship page.'
      });
    }

    const effectiveEndDate = studentMatch?.end_date || fallbackReg?.end_date || null;
    if (effectiveEndDate && new Date() > new Date(effectiveEndDate)) {
      return res.status(403).json({
        error: 'Your internship access has automatically expired. Please contact DAKH Edu Solutions.'
      });
    }

    // 2. Verify password using a disposable auth client (NEVER mutate supabaseAdmin singleton!)
    const candidateAuthEmails = [loginEmail];
    if (fallbackReg?.email) {
      const regEmailLower = fallbackReg.email.trim().toLowerCase();
      if (regEmailLower && !candidateAuthEmails.includes(regEmailLower)) {
        candidateAuthEmails.push(regEmailLower);
      }
    }

    let authSession = null;
    for (const candidateEmail of candidateAuthEmails) {
      const authClient = createSupabaseAuthClient();
      const { data: signInData, error: signInErr } = await authClient.auth.signInWithPassword({
        email: candidateEmail,
        password: cleanPassword
      });
      if (!signInErr && signInData?.session) {
        authSession = signInData.session;
        break;
      }
    }

    // Fallback: if student.auth_id exists and email was updated after creation, verify against the linked Auth user's email
    if (!authSession && studentMatch?.auth_id) {
      const { data: linkedAuth } = await supabaseAdmin.auth.admin.getUserById(studentMatch.auth_id);
      const linkedEmail = (linkedAuth?.user?.email || '').trim().toLowerCase();
      if (linkedEmail && !candidateAuthEmails.includes(linkedEmail)) {
        const linkedClient = createSupabaseAuthClient();
        const { data: linkedSignIn, error: linkedErr } = await linkedClient.auth.signInWithPassword({
          email: linkedEmail,
          password: cleanPassword
        });
        if (!linkedErr && linkedSignIn?.session) {
          authSession = linkedSignIn.session;
        }
      }
    }

    if (!authSession && studentMatch?.password && constantTimeEqual(studentMatch.password, cleanPassword)) {
      // Verified against legacy stored password — seamlessly migrate to Supabase Auth & clear plaintext!
      let targetAuthId = studentMatch.auth_id || null;

      if (targetAuthId) {
        const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(targetAuthId, {
          email: loginEmail,
          password: cleanPassword,
          email_confirm: true
        });
        if (updErr) targetAuthId = null;
      }
      if (!targetAuthId) {
        const { data: createdAuth, error: createAuthErr } = await supabaseAdmin.auth.admin.createUser({
          email: loginEmail,
          password: cleanPassword,
          email_confirm: true
        });
        if (!createAuthErr && createdAuth?.user?.id) {
          targetAuthId = createdAuth.user.id;
        } else {
          // User may already exist in auth.users by email — paginate cleanly to locate and update password
          for (let page = 1; page <= 10 && !targetAuthId; page++) {
            const { data: listData, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
              page,
              perPage: 1000
            });
            if (listErr) break;
            const users = listData?.users || [];
            const existingAuth = users.find((u) => u.email?.toLowerCase() === loginEmail);
            if (existingAuth?.id) {
              targetAuthId = existingAuth.id;
              await supabaseAdmin.auth.admin.updateUserById(targetAuthId, {
                password: cleanPassword,
                email_confirm: true
              });
            }
            if (users.length < 1000) break;
          }
        }
      }

      const migratedClient = createSupabaseAuthClient();
      const { data: migratedSignIn } = await migratedClient.auth.signInWithPassword({
        email: loginEmail,
        password: cleanPassword
      });
      if (migratedSignIn?.session) {
        authSession = migratedSignIn.session;
      }

      if (targetAuthId) {
        await supabaseAdmin
          .from('students')
          .update({ auth_id: targetAuthId, password: null })
          .eq('id', studentMatch.id);
      }
    }

    if (!authSession) {
      return res.status(401).json({ error: 'Invalid Login ID / Email or Password.' });
    }

    // Auto-provision missing students row if student authenticated via an Approved registration
    if (!studentMatch && fallbackReg) {
      const { data: insertedStudent } = await supabaseAdmin
        .from('students')
        .insert([{
          auth_id: authSession.user.id,
          registration_id: fallbackReg.id,
          full_name: fallbackReg.full_name || 'Student',
          email: loginEmail,
          intern_number: fallbackReg.intern_number || null,
          domain: fallbackReg.domain || null,
          duration: fallbackReg.internship_duration || null,
          start_date: fallbackReg.start_date || null,
          end_date: fallbackReg.end_date || null,
          password: null,
          status: 'Active'
        }])
        .select('id, auth_id, intern_number, password')
        .maybeSingle();
      if (insertedStudent) studentMatch = insertedStudent;
    }

    // Ensure auth_id & intern_number are synced & clear any remaining plaintext password
    if (studentMatch && (!studentMatch.auth_id || studentMatch.password || (!studentMatch.intern_number && fallbackReg?.intern_number))) {
      await supabaseAdmin
        .from('students')
        .update({
          auth_id: authSession.user.id,
          password: null,
          ...(!studentMatch.intern_number && fallbackReg?.intern_number
            ? { intern_number: fallbackReg.intern_number }
            : {})
        })
        .eq('id', studentMatch.id);
    }

    return res.status(200).json({
      success: true,
      session: {
        access_token: authSession.access_token,
        refresh_token: authSession.refresh_token
      }
    });
  } catch (err) {
    console.error('[student_login] Error:', err);
    return res.status(500).json({ error: 'Authentication service error. Please try again.' });
  }
}

async function handleGrowthPartnerRegister(req, res) {
  const rl = checkRateLimit(`gp-register:${getClientIp(req)}`, 8, 60_000);
  if (!rl.allowed) {
    return res.status(429).json({
      error: `Too many registration attempts. Please retry in ${rl.retryAfterSec}s.`
    });
  }

  try {
    const result = await registerGrowthPartner(req.body || {});
    if (!result.ok) {
      return res.status(result.statusCode).json({ error: result.error });
    }
    return res.status(200).json({ success: true, partner: result.partner });
  } catch (err) {
    console.error('[growth_partner_register] Error:', err);
    return res.status(500).json({ error: err.message || 'Registration failed. Please try again.' });
  }
}

async function handleWorkspaceSession(req, res, adminOnly = false) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  try {
    const verification = adminOnly
      ? await verifyWorkspaceAdminSession(token)
      : await verifyWorkspaceSession(token);
    if (!verification.authorized) {
      return res.status(verification.statusCode).json({
        authorized: false,
        code: verification.code,
        error: verification.error
      });
    }
    return res.status(200).json({
      authorized: true,
      isAdmin: Boolean(verification.isAdmin),
      workspaceTarget: verification.workspaceTarget,
      ...(verification.admin ? { admin: verification.admin } : {}),
      ...(verification.partner ? { partner: verification.partner } : {})
    });
  } catch (err) {
    console.error('[workspace_session] Error:', err);
    return res.status(500).json({ authorized: false, error: 'Workspace session verification failed.' });
  }
}

async function handleGrowthPartnerSession(req, res) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  try {
    const verification = await verifyGrowthPartnerSession(token);
    if (!verification.authorized) {
      return res.status(verification.statusCode).json({
        authorized: false,
        code: verification.code,
        error: verification.error
      });
    }
    return res.status(200).json({
      authorized: true,
      partner: verification.partner
    });
  } catch (err) {
    console.error('[growth_partner_session] Error:', err);
    return res.status(500).json({ authorized: false, error: 'Session verification failed.' });
  }
}

/**
 * POST /api/submit-payment-utr
 *
 * Allows students who registered earlier without paying (or without UTR)
 * to submit their payment UTR against their existing registration.
 *
 * Rules:
 *  - Verifies registrationId and UTR number.
 *  - Strictly authorized via Supabase Auth JWT bearer token belonging to the student.
 *    Email addresses and UTRs alone NEVER serve as authorization.
 *  - Updates the SAME existing registration record:
 *      * utr_number = new UTR
 *      * payment_completed = true
 *      * status = 'Pending' (or Payment Verification Pending)
 *  - Does NOT create a duplicate registration record.
 *  - Does NOT send another thank-you / registration acknowledgement email.
 *  - The offer letter email is NOT sent here — it remains strictly tied to admin approval.
 *
 * Returns:
 *  200 { success: true, message: "Payment UTR submitted. Payment verification is now pending." }
 *  400 { error } — missing / invalid input
 *  401 { error } — unauthorized
 *  404 { error } — registration not found
 *  500 { error } — server error
 */
async function handleGrowthHubAction(req, res, action) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  try {
    const verification = await verifyGrowthPartnerSession(token);
    if (!verification.authorized) {
      return res.status(verification.statusCode).json({
        success: false,
        authorized: false,
        code: verification.code,
        error: verification.error
      });
    }

    const partner = verification.partner;

    if (action === 'growth_hub_dashboard') {
      const dashboard = await loadGrowthHubDashboard(partner);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ success: true, ...dashboard });
    }

    const dbRow = await ensurePartnerDbRow(partner);

    if (action === 'growth_hub_withdraw') {
      const result = await requestPartnerWithdrawal({
        partnerDbId: dbRow?.id,
        amount: req.body?.amount,
        upiId: req.body?.upiId,
        actorEmail: partner.email
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        withdrawal: result.withdrawal,
        message: result.message,
        error: result.error
      });
    }

    if (action === 'growth_hub_claim') {
      const result = await submitMissingReferralClaim({
        partnerDbId: dbRow?.id,
        studentEmail: req.body?.studentEmail,
        studentPhone: req.body?.studentPhone,
        proofNote: req.body?.proofNote,
        actorEmail: partner.email
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        claim: result.claim,
        message: result.message,
        error: result.error
      });
    }

    if (action === 'growth_hub_promotion_request') {
      const result = await requestCareerPromotion({
        partnerDbId: dbRow?.id,
        currentRole: partner.role,
        statement: req.body?.statement,
        actorEmail: partner.email
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        request: result.request,
        message: result.message,
        error: result.error
      });
    }

    if (action === 'growth_hub_achievement_celebration_seen') {
      if (!dbRow?.id) {
        return res.status(404).json({ success: false, error: 'Partner profile not found.' });
      }
      const seenResult = await markAchievementCelebrationSeen(dbRow.id);
      return res.status(200).json({ success: true, ...seenResult });
    }

    if (action === 'growth_hub_achievement_download') {
      if (!dbRow?.id) {
        return res.status(404).json({ success: false, error: 'Partner profile not found.' });
      }

      // Prevent cross-member downloads even if a client passes another memberId
      if (req.body?.memberId && String(req.body.memberId).trim() !== String(dbRow.id)) {
        return res.status(403).json({
          success: false,
          code: 'FORBIDDEN_MEMBER_ACCESS',
          error: 'Forbidden: You can only download your own Certificate of Achievement.'
        });
      }

      const verifiedCount = await countVerifiedPaidReferralsForMember(dbRow);
      const achievement = await getOrAutoIssueAchievementCertificate(dbRow, verifiedCount);

      if (achievement.migrationRequired) {
        return res.status(503).json({
          success: false,
          code: 'MIGRATION_REQUIRED',
          error: 'Achievement certificate system is awaiting one-time database setup.'
        });
      }

      if (!achievement.roleAllowed || !achievement.eligible || !achievement.certificate) {
        return res.status(403).json({
          success: false,
          code: 'NOT_ELIGIBLE',
          verifiedReferrals: achievement.verifiedReferrals,
          requiredReferrals: ACHIEVEMENT_THRESHOLD,
          error: `At least ${ACHIEVEMENT_THRESHOLD} verified paid referrals are required to unlock your Certificate of Achievement (current: ${achievement.verifiedReferrals}/${ACHIEVEMENT_THRESHOLD}).`
        });
      }

      if (achievement.certificate.status !== 'Issued') {
        return res.status(403).json({
          success: false,
          code: 'CERTIFICATE_REVOKED',
          error: 'This certificate is currently not active.'
        });
      }

      const { pdfBytes } = await generateAchievementCertificatePdf({
        recipientName: achievement.certificate.recipientName,
        certificateId: achievement.certificate.certificateId,
        issueDate: achievement.certificate.issueDateIso || achievement.certificate.issueDate
      });

      const disposition = req.body?.disposition === 'inline' ? 'inline' : 'attachment';
      const safeFileId = achievement.certificate.certificateId.replace(/[^A-Za-z0-9_-]/g, '_');

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="DAKH_Achievement_${safeFileId}.pdf"`
      );
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Certificate-Id', achievement.certificate.certificateId);
      return res.status(200).send(Buffer.from(pdfBytes));
    }

    if (action === 'growth_hub_change_password') {
      const result = await changePartnerOwnPassword({
        authUserId: partner.id,
        newPassword: req.body?.newPassword
      });
      return res.status(result.statusCode).json({
        success: result.ok,
        message: result.message,
        error: result.error
      });
    }

    if (action === 'growth_hub_profile_update') {
      const cleanName = String(req.body?.fullName || partner.fullName || '').trim();
      const cleanCollege = String(req.body?.college || partner.college || '').trim();
      const cleanPhone = String(req.body?.phone || partner.phone || '').trim();
      const cleanUpi = String(req.body?.upiId || '').trim();

      if (!cleanName) return res.status(400).json({ success: false, error: 'Full name cannot be empty.' });

      await supabaseAdmin.auth.admin.updateUserById(partner.id, {
        user_metadata: {
          full_name: cleanName,
          college: cleanCollege,
          phone: cleanPhone,
          upi_id: cleanUpi
        }
      });

      if (dbRow?.id) {
        await supabaseAdmin
          .from('growth_partners')
          .update({
            full_name: cleanName,
            college: cleanCollege,
            phone: cleanPhone,
            upi_id: cleanUpi || null,
            updated_at: new Date().toISOString()
          })
          .eq('id', dbRow.id);
      }

      return res.status(200).json({ success: true, message: 'Profile updated successfully.' });
    }

    return res.status(400).json({ success: false, error: 'Unsupported Growth Hub action.' });
  } catch (err) {
    console.error(`[${action}] Error:`, err);
    return res.status(500).json({ success: false, error: err.message || 'Workspace request failed.' });
  }
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (req.body?.action === 'student_login') {
    return handleStudentLogin(req, res);
  }

  if (req.body?.action === 'growth_partner_register') {
    return handleGrowthPartnerRegister(req, res);
  }

  if (req.body?.action === 'workspace_session') {
    return handleWorkspaceSession(req, res, false);
  }

  if (req.body?.action === 'workspace_admin_session') {
    return handleWorkspaceSession(req, res, true);
  }

  if (req.body?.action === 'growth_partner_session') {
    return handleGrowthPartnerSession(req, res);
  }

  if (
    req.body?.action === 'growth_hub_dashboard' ||
    req.body?.action === 'growth_hub_withdraw' ||
    req.body?.action === 'growth_hub_claim' ||
    req.body?.action === 'growth_hub_promotion_request' ||
    req.body?.action === 'growth_hub_profile_update' ||
    req.body?.action === 'growth_hub_change_password' ||
    req.body?.action === 'growth_hub_achievement_download' ||
    req.body?.action === 'growth_hub_achievement_celebration_seen'
  ) {
    return handleGrowthHubAction(req, res, req.body.action);
  }

  const rl = checkRateLimit(`utr:${getClientIp(req)}`, 15, 60_000);
  if (!rl.allowed) {
    return res.status(429).json({
      error: `Too many requests. Please retry in ${rl.retryAfterSec}s.`
    });
  }

  const { registrationId, utrNumber } = req.body || {};

  if (!registrationId || typeof registrationId !== 'string') {
    return res.status(400).json({ error: 'Missing or invalid registrationId' });
  }

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID_RE.test(registrationId)) {
    return res.status(400).json({ error: 'registrationId must be a valid UUID' });
  }

  if (!utrNumber || typeof utrNumber !== 'string' || !utrNumber.trim()) {
    return res.status(400).json({ error: 'Please provide a valid transaction reference / UTR number.' });
  }

  // Verify server configuration
  if (!process.env.SUPABASE_URL && !process.env.VITE_SUPABASE_URL) {
    return res.status(500).json({ error: 'Server configuration error: SUPABASE_URL is missing' });
  }
  if (!process.env.SUPABASE_SECRET_KEY && !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(500).json({ error: 'Server configuration error: SUPABASE_SECRET_KEY is missing' });
  }

  try {
    // 1. Fetch existing registration
    const { data: reg, error: fetchErr } = await supabaseAdmin
      .from('registrations')
      .select('id, email, full_name, status, utr_number, payment_completed')
      .eq('id', registrationId)
      .maybeSingle();

    if (fetchErr) {
      console.error('[submit-payment-utr] DB fetch error:', fetchErr);
      return res.status(500).json({ error: 'Database error while retrieving registration' });
    }

    if (!reg) {
      return res.status(404).json({ error: 'Registration not found' });
    }

    // 2. Strict Session Authorization
    // Email addresses and UTRs must NEVER serve as authorization.
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Authentication session required' });
    }

    const token = authHeader.split(' ')[1];
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);

    if (authError || !user || !user.email) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired authentication session' });
    }

    if (user.email.toLowerCase() !== reg.email.toLowerCase()) {
      return res.status(403).json({ error: 'Forbidden: You are not authorized to update this registration' });
    }

    // If registration is already approved, advise the student
    if (reg.status === 'Approved') {
      return res.status(200).json({
        success: true,
        alreadyApproved: true,
        message: 'This registration has already been verified and approved.'
      });
    }

    // 3. Update the SAME registration record (Payment verification pending)
    const cleanUtr = utrNumber.trim();
    const { data: updatedReg, error: updateErr } = await supabaseAdmin
      .from('registrations')
      .update({
        utr_number: cleanUtr,
        payment_completed: true,
        status: 'Pending' // Keeps in Pending for admin review
      })
      .eq('id', registrationId)
      .select()
      .single();

    if (updateErr) {
      console.error('[submit-payment-utr] Update error:', updateErr);
      return res.status(500).json({ error: 'Failed to update payment details' });
    }

    return res.status(200).json({
      success: true,
      message: 'Payment reference submitted successfully. Payment verification is now pending review.',
      registration: updatedReg
    });

  } catch (err) {
    console.error('[submit-payment-utr] Error:', err);
    return res.status(500).json({ error: err.message });
  }
}
