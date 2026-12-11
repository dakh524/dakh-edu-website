import { supabaseAdmin } from './supabaseServer.js';
import { deriveCertificateId, hasInternshipEnded } from './certificateUtils.js';

export const PROTECTED_ROLES = new Set([
  'admin',
  'ceo',
  'superadmin',
  'growth_partner',
  'partner',
  'team',
  'staff',
  'mentor',
  'telecaller',
  'sales',
  'manager',
  'hr',
  'operations'
]);

export function getProtectedAdminEmails() {
  return new Set(
    [
      process.env.VITE_ADMIN_EMAIL,
      'ceo@dakhedusolutions.in',
      'dakhedusolution@gmail.com',
      'admin@dakhedusolutions.in'
    ]
      .filter(Boolean)
      .map((e) => e.trim().toLowerCase())
  );
}

/**
 * Pure, deterministic eligibility evaluator for safe Supabase Auth account cleanup.
 * Returns { eligible: boolean, reason: string, details: object }.
 */
export function evaluateAuthCleanupEligibility({
  authUser,
  studentRecords = [],
  registrationRecords = [],
  certificateOutboxRows = [],
  legacyCertificates = [],
  teamMemberRow = null,
  hasActiveColdLeads = false,
  adminEmails = getProtectedAdminEmails()
}) {
  if (!authUser || !authUser.id) {
    return {
      eligible: false,
      reason: 'NO_AUTH_ACCOUNT',
      message: 'No active Supabase Auth account exists for this intern.'
    };
  }

  const email = (authUser.email || '').trim().toLowerCase();
  if (!email) {
    return {
      eligible: false,
      reason: 'MISSING_EMAIL',
      message: 'Auth user has no email address; skipped for safety.'
    };
  }

  // 1. Strict Admin email protection
  if (adminEmails.has(email)) {
    return {
      eligible: false,
      reason: 'PROTECTED_ADMIN_ACCOUNT',
      message: 'Protected administrator account.'
    };
  }

  // 2. Strict Team Member table protection
  if (teamMemberRow) {
    return {
      eligible: false,
      reason: 'PROTECTED_TEAM_MEMBER',
      message: `Protected team member account (${teamMemberRow.role || 'team'}).`
    };
  }

  // 3. Strict Supabase Auth metadata role protection (Growth Partner, Staff, Admin, etc.)
  const userRole = String(authUser.user_metadata?.role || '').trim().toLowerCase();
  const appRole = String(authUser.app_metadata?.role || '').trim().toLowerCase();
  const multiRoles = [
    ...(Array.isArray(authUser.user_metadata?.roles) ? authUser.user_metadata.roles : []),
    ...(Array.isArray(authUser.app_metadata?.roles) ? authUser.app_metadata.roles : [])
  ].map((r) => String(r).trim().toLowerCase());

  const allRoles = [userRole, appRole, ...multiRoles].filter(Boolean);
  const matchedProtectedRole = allRoles.find((r) => PROTECTED_ROLES.has(r));
  if (matchedProtectedRole) {
    return {
      eligible: false,
      reason:
        matchedProtectedRole === 'growth_partner'
          ? 'PROTECTED_GROWTH_PARTNER'
          : 'PROTECTED_PLATFORM_ROLE',
      message: `Account holds protected platform role: ${matchedProtectedRole}.`
    };
  }

  // 4. Cold calling / outreach active assignment protection
  if (hasActiveColdLeads) {
    return {
      eligible: false,
      reason: 'PROTECTED_ACTIVE_OUTREACH',
      message: 'Account has active outreach / cold calling lead assignments.'
    };
  }

  // 5. Must actually belong to an intern record (never delete non-intern auth accounts!)
  if (studentRecords.length === 0 && registrationRecords.length === 0) {
    return {
      eligible: false,
      reason: 'NOT_AN_INTERN_ACCOUNT',
      message: 'No linked internship or student record found; skipped for safety.'
    };
  }

  // Build lookup of registrations that have a confirmed 'sent' certificate
  const sentCertRegIds = new Set(
    (certificateOutboxRows || [])
      .filter((o) => o.event_type === 'CERTIFICATE_DISPATCH' && o.status === 'sent' && o.registration_id)
      .map((o) => o.registration_id)
  );

  const scheduledCertRegIds = new Set(
    (certificateOutboxRows || [])
      .filter((o) => o.event_type === 'CERTIFICATE_DISPATCH' && o.status === 'scheduled' && o.registration_id)
      .map((o) => o.registration_id)
  );

  const regById = new Map((registrationRecords || []).map((r) => [r.id, r]));

  const isRegistrationCertIssued = (reg) => {
    if (!reg) return false;
    if (reg.cert_email_status === 'sent') return true;
    if (sentCertRegIds.has(reg.id)) return true;
    return false;
  };

  // 6. Check for ANY other active / ongoing internship in `students`
  for (const s of studentRecords) {
    const status = String(s.status || 'Active').trim();
    const linkedReg = s.registration_id ? regById.get(s.registration_id) : null;
    const certIssued = isRegistrationCertIssued(linkedReg);

    // If student is still Active (and hasn't had their certificate issued), protect!
    if (status === 'Active' && !certIssued) {
      return {
        eligible: false,
        reason: 'HAS_ACTIVE_INTERNSHIP',
        message: `Intern still has an active internship (${s.domain || s.intern_number || s.id}).`
      };
    }

    // Even if marked Completed, if end_date is still in the future and cert not issued, protect!
    if (s.end_date && !hasInternshipEnded(s.end_date) && !certIssued) {
      return {
        eligible: false,
        reason: 'INTERNSHIP_NOT_ENDED',
        message: `Internship end date (${s.end_date}) has not passed yet.`
      };
    }
  }

  // 7. Check for ANY other active / ongoing registration in `registrations`
  for (const reg of registrationRecords) {
    const regStatus = String(reg.status || '').trim();
    if (regStatus === 'Rejected' || regStatus === 'Cancelled') continue;

    if (scheduledCertRegIds.has(reg.id) || reg.cert_email_status === 'scheduled') {
      return {
        eligible: false,
        reason: 'CERTIFICATE_SCHEDULED_NOT_ISSUED',
        message: `Certificate for ${reg.intern_number || reg.domain || reg.id} is scheduled but not yet issued.`
      };
    }

    if (!isRegistrationCertIssued(reg)) {
      return {
        eligible: false,
        reason: 'HAS_UNCOMPLETED_REGISTRATION',
        message: `Registration ${reg.intern_number || reg.id} (${regStatus || 'Pending'}) does not have an issued certificate yet.`
      };
    }
  }

  // 8. Confirm at least ONE completed internship with an officially issued certificate
  const completedReg = (registrationRecords || []).find((r) => isRegistrationCertIssued(r)) || null;
  const completedStudent =
    (studentRecords || []).find((s) => s.status === 'Completed') ||
    (completedReg
      ? (studentRecords || []).find((s) => s.registration_id === completedReg.id)
      : null) ||
    studentRecords[0] ||
    null;

  const hasLegacyCert = (legacyCertificates || []).length > 0;
  const hasIssuedCert = Boolean(completedReg) || (completedStudent?.status === 'Completed' && hasLegacyCert);

  if (!hasIssuedCert) {
    return {
      eligible: false,
      reason: 'CERTIFICATE_NOT_ISSUED',
      message: 'Certificate has not been officially issued yet.'
    };
  }

  // Derive certificate ID for audit trail
  const matchingOutbox = completedReg
    ? (certificateOutboxRows || []).find(
        (o) => o.registration_id === completedReg.id && o.event_type === 'CERTIFICATE_DISPATCH' && o.status === 'sent'
      )
    : null;

  const certificateId =
    matchingOutbox?.payload?.certificateId ||
    deriveCertificateId(
      completedReg?.intern_number || completedStudent?.intern_number || legacyCertificates[0]?.certificate_code || ''
    ) ||
    null;

  return {
    eligible: true,
    reason: 'ELIGIBLE_COMPLETED_CERT_ISSUED',
    message: 'Completed internship with issued certificate and no other active role or internship.',
    details: {
      authUserId: authUser.id,
      email,
      fullName:
        completedStudent?.full_name ||
        completedReg?.full_name ||
        authUser.user_metadata?.full_name ||
        email,
      studentId: completedStudent?.id || null,
      registrationId: completedReg?.id || completedStudent?.registration_id || null,
      internNumber: completedReg?.intern_number || completedStudent?.intern_number || null,
      domain: completedReg?.domain || completedStudent?.domain || null,
      endDate: completedReg?.end_date || completedStudent?.end_date || null,
      certificateId,
      certIssuedAt: completedReg?.cert_email_sent_at || matchingOutbox?.processed_at || null,
      linkedStudentIds: studentRecords.map((s) => s.id)
    }
  };
}

/**
 * Paginates through all Supabase Auth users safely (up to 10,000 users).
 */
async function listAllAuthUsers(client) {
  const allUsers = [];
  let page = 1;
  const perPage = 1000;

  while (page <= 10) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const batch = data?.users || [];
    allUsers.push(...batch);
    if (batch.length < perPage) break;
    page += 1;
  }

  return allUsers;
}

/**
 * Records a cleanup audit / failure entry.
 * Primary store: public.auth_cleanup_logs (if migration has been applied).
 * Fallback store: public.email_outbox (event_type = 'AUTH_CLEANUP_AUDIT') when registration_id exists.
 */
export async function recordCleanupAudit(client, entry) {
  const nowIso = new Date().toISOString();
  const row = {
    auth_user_id: entry.authUserId || null,
    email: (entry.email || '').trim().toLowerCase(),
    student_id: entry.studentId || null,
    registration_id: entry.registrationId || null,
    certificate_id: entry.certificateId || null,
    status: entry.status || 'failed',
    reason: entry.reason || null,
    error_message: entry.errorMessage || null,
    attempts: entry.attempts || 1,
    triggered_by: entry.triggeredBy || 'admin',
    updated_at: nowIso
  };

  try {
    if (entry.existingLogId) {
      const { data, error } = await client
        .from('auth_cleanup_logs')
        .update(row)
        .eq('id', entry.existingLogId)
        .select('id')
        .maybeSingle();
      if (!error && data) return { storedIn: 'auth_cleanup_logs', id: data.id };
    } else {
      const { data, error } = await client
        .from('auth_cleanup_logs')
        .insert({ ...row, created_at: nowIso })
        .select('id')
        .maybeSingle();
      if (!error && data) return { storedIn: 'auth_cleanup_logs', id: data.id };
    }
  } catch {
    // Table may not exist yet before SQL migration is executed — fall through gracefully
  }

  // Fallback: store retryable record in email_outbox if registration_id is available
  if (entry.registrationId) {
    try {
      const outboxStatus = entry.status === 'deleted' ? 'sent' : 'failed';
      await client.from('email_outbox').upsert(
        {
          registration_id: entry.registrationId,
          event_type: 'AUTH_CLEANUP_AUDIT',
          payload: {
            authUserId: row.auth_user_id,
            email: row.email,
            studentId: row.student_id,
            certificateId: row.certificate_id,
            cleanupStatus: row.status,
            reason: row.reason,
            triggeredBy: row.triggered_by,
            recordedAt: nowIso
          },
          status: outboxStatus,
          attempts: row.attempts,
          max_attempts: 5,
          last_error: row.error_message,
          processed_at: outboxStatus === 'sent' ? nowIso : null,
          last_attempt_at: nowIso
        },
        { onConflict: 'registration_id,event_type' }
      );
      return { storedIn: 'email_outbox', id: null };
    } catch {
      // Non-fatal
    }
  }

  return { storedIn: 'none', id: null };
}

/**
 * Loads previously failed cleanup records for admin visibility & retry.
 */
export async function fetchFailedCleanupLogs(client = supabaseAdmin) {
  const failed = [];

  try {
    const { data, error } = await client
      .from('auth_cleanup_logs')
      .select('*')
      .eq('status', 'failed')
      .order('updated_at', { ascending: false })
      .limit(100);

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        failed.push({
          logId: row.id,
          source: 'auth_cleanup_logs',
          authUserId: row.auth_user_id,
          email: row.email,
          studentId: row.student_id,
          registrationId: row.registration_id,
          certificateId: row.certificate_id,
          errorMessage: row.error_message,
          attempts: row.attempts || 1,
          updatedAt: row.updated_at
        });
      }
      return failed;
    }
  } catch {
    // Fall back to email_outbox
  }

  try {
    const { data: outboxFailed } = await client
      .from('email_outbox')
      .select('id, registration_id, payload, attempts, last_error, last_attempt_at')
      .eq('event_type', 'AUTH_CLEANUP_AUDIT')
      .eq('status', 'failed')
      .order('last_attempt_at', { ascending: false })
      .limit(100);

    for (const row of outboxFailed || []) {
      failed.push({
        logId: row.id,
        source: 'email_outbox',
        authUserId: row.payload?.authUserId || null,
        email: row.payload?.email || '',
        studentId: row.payload?.studentId || null,
        registrationId: row.registration_id,
        certificateId: row.payload?.certificateId || null,
        errorMessage: row.last_error || 'Unknown cleanup error',
        attempts: row.attempts || 1,
        updatedAt: row.last_attempt_at
      });
    }
  } catch {
    // Non-fatal
  }

  return failed;
}

/**
 * Read-only DRY-RUN preview of all Supabase Auth accounts.
 * Performs ZERO mutations or deletions.
 */
export async function buildAuthCleanupDryRunPreview({ client = supabaseAdmin } = {}) {
  const [
    authUsers,
    { data: allStudents },
    { data: allRegistrations },
    { data: allCertOutbox },
    { data: allLegacyCerts },
    { data: allTeamMembers },
    failedRetryable
  ] = await Promise.all([
    listAllAuthUsers(client),
    client
      .from('students')
      .select('id, auth_id, registration_id, full_name, email, intern_number, domain, status, end_date, created_at'),
    client
      .from('registrations')
      .select('id, full_name, email, intern_number, domain, status, end_date, cert_email_status, cert_email_sent_at, created_at'),
    client
      .from('email_outbox')
      .select('id, registration_id, event_type, status, payload, processed_at')
      .eq('event_type', 'CERTIFICATE_DISPATCH'),
    client.from('certificates').select('id, email, certificate_code'),
    client.from('team_members').select('email, role'),
    fetchFailedCleanupLogs(client)
  ]);

  // Optional check for active cold_leads assignees (if table exists)
  const activeColdLeadAssignees = new Set();
  try {
    const { data: leads } = await client
      .from('cold_leads')
      .select('assigned_to, status')
      .neq('status', 'Closed');
    for (const l of leads || []) {
      if (l.assigned_to) activeColdLeadAssignees.add(String(l.assigned_to).trim().toLowerCase());
    }
  } catch {
    // Table may not exist in some environments
  }

  const teamByEmail = new Map();
  for (const tm of allTeamMembers || []) {
    if (tm.email) teamByEmail.set(tm.email.trim().toLowerCase(), tm);
  }

  const studentsByEmail = new Map();
  const studentsByAuthId = new Map();
  for (const s of allStudents || []) {
    const e = (s.email || '').trim().toLowerCase();
    if (e) {
      if (!studentsByEmail.has(e)) studentsByEmail.set(e, []);
      studentsByEmail.get(e).push(s);
    }
    if (s.auth_id) {
      if (!studentsByAuthId.has(s.auth_id)) studentsByAuthId.set(s.auth_id, []);
      studentsByAuthId.get(s.auth_id).push(s);
    }
  }

  const regsByEmail = new Map();
  for (const r of allRegistrations || []) {
    const e = (r.email || '').trim().toLowerCase();
    if (!e) continue;
    if (!regsByEmail.has(e)) regsByEmail.set(e, []);
    regsByEmail.get(e).push(r);
  }

  const outboxByRegId = new Map();
  for (const o of allCertOutbox || []) {
    if (!o.registration_id) continue;
    if (!outboxByRegId.has(o.registration_id)) outboxByRegId.set(o.registration_id, []);
    outboxByRegId.get(o.registration_id).push(o);
  }

  const legacyByEmail = new Map();
  for (const c of allLegacyCerts || []) {
    const e = (c.email || '').trim().toLowerCase();
    if (!e) continue;
    if (!legacyByEmail.has(e)) legacyByEmail.set(e, []);
    legacyByEmail.get(e).push(c);
  }

  const adminEmails = getProtectedAdminEmails();
  const eligible = [];
  const protectedOrSkipped = [];

  for (const authUser of authUsers) {
    const email = (authUser.email || '').trim().toLowerCase();

    // Combine student rows matched by email OR auth_id (deduped by id)
    const studentMap = new Map();
    for (const s of studentsByEmail.get(email) || []) studentMap.set(s.id, s);
    for (const s of studentsByAuthId.get(authUser.id) || []) studentMap.set(s.id, s);
    const studentRecords = Array.from(studentMap.values());

    const registrationRecords = regsByEmail.get(email) || [];
    const certificateOutboxRows = [];
    for (const r of registrationRecords) {
      for (const o of outboxByRegId.get(r.id) || []) certificateOutboxRows.push(o);
    }
    const legacyCertificates = legacyByEmail.get(email) || [];
    const teamMemberRow = teamByEmail.get(email) || null;
    const hasActiveColdLeads = activeColdLeadAssignees.has(email);

    const evalResult = evaluateAuthCleanupEligibility({
      authUser,
      studentRecords,
      registrationRecords,
      certificateOutboxRows,
      legacyCertificates,
      teamMemberRow,
      hasActiveColdLeads,
      adminEmails
    });

    if (evalResult.eligible) {
      eligible.push({
        ...evalResult.details,
        reason: evalResult.reason,
        message: evalResult.message
      });
    } else {
      protectedOrSkipped.push({
        authUserId: authUser.id,
        email,
        fullName:
          studentRecords[0]?.full_name ||
          registrationRecords[0]?.full_name ||
          authUser.user_metadata?.full_name ||
          email,
        role: authUser.user_metadata?.role || teamMemberRow?.role || (studentRecords.length > 0 ? 'intern' : 'user'),
        reason: evalResult.reason,
        message: evalResult.message
      });
    }
  }

  return {
    dryRun: true,
    generatedAt: new Date().toISOString(),
    summary: {
      totalAuthUsersScanned: authUsers.length,
      eligibleCount: eligible.length,
      protectedOrSkippedCount: protectedOrSkipped.length,
      failedRetryableCount: failedRetryable.length
    },
    eligible,
    protectedOrSkipped,
    failedRetryable
  };
}

/**
 * Safely deletes ONE verified eligible Supabase Auth user while guaranteeing
 * 100% preservation of public.students, public.registrations, public.lms_submissions,
 * public.lms_student_progress, and certificates.
 *
 * Defense-in-depth sequence:
 *   1. Re-evaluate eligibility fresh from the database (never trust client payload).
 *   2. Pre-unlink `students.auth_id = NULL` BEFORE calling `auth.admin.deleteUser(authUserId)`
 *      so even if `students_auth_id_fkey` still has `ON DELETE CASCADE`, ZERO student or LMS rows are deleted.
 *   3. Call `auth.admin.deleteUser(authUserId)`.
 *   4. If deletion fails, restore `students.auth_id = authUserId` and record a retryable failure log.
 *   5. If deletion succeeds, record a `deleted` audit entry.
 */
export async function executeSafeAuthCleanupForUser({
  authUserId,
  triggeredBy = 'admin',
  existingLogId = null,
  previousAttempts = 0,
  client = supabaseAdmin
}) {
  if (!authUserId) {
    return { success: false, status: 'invalid', error: 'Missing authUserId.' };
  }

  // 1. Fetch fresh Auth user
  const { data: userRes, error: getUserErr } = await client.auth.admin.getUserById(authUserId);
  if (getUserErr || !userRes?.user) {
    // If already gone from Auth, mark clean
    const notFound = /not found|404/i.test(getUserErr?.message || '');
    if (notFound) {
      return {
        success: true,
        status: 'already_deleted',
        message: 'Supabase Auth account was already removed.'
      };
    }
    return {
      success: false,
      status: 'failed',
      error: getUserErr?.message || 'Unable to fetch Auth user.'
    };
  }

  const authUser = userRes.user;
  const email = (authUser.email || '').trim().toLowerCase();

  // 2. Fetch all linked records fresh
  const [
    { data: studentsByEmail },
    { data: studentsByAuth },
    { data: registrationRecords },
    { data: legacyCertificates },
    { data: teamMemberRow }
  ] = await Promise.all([
    client
      .from('students')
      .select('id, auth_id, registration_id, full_name, email, intern_number, domain, status, end_date')
      .ilike('email', email),
    client
      .from('students')
      .select('id, auth_id, registration_id, full_name, email, intern_number, domain, status, end_date')
      .eq('auth_id', authUserId),
    client
      .from('registrations')
      .select('id, full_name, email, intern_number, domain, status, end_date, cert_email_status, cert_email_sent_at')
      .ilike('email', email),
    client.from('certificates').select('id, email, certificate_code').ilike('email', email),
    client.from('team_members').select('email, role').ilike('email', email).maybeSingle()
  ]);

  const studentMap = new Map();
  for (const s of studentsByEmail || []) studentMap.set(s.id, s);
  for (const s of studentsByAuth || []) studentMap.set(s.id, s);
  const studentRecords = Array.from(studentMap.values());

  const regIds = (registrationRecords || []).map((r) => r.id).filter(Boolean);
  let certificateOutboxRows = [];
  if (regIds.length > 0) {
    const { data: outboxRows } = await client
      .from('email_outbox')
      .select('id, registration_id, event_type, status, payload, processed_at')
      .in('registration_id', regIds)
      .eq('event_type', 'CERTIFICATE_DISPATCH');
    certificateOutboxRows = outboxRows || [];
  }

  let hasActiveColdLeads = false;
  try {
    const { count } = await client
      .from('cold_leads')
      .select('id', { count: 'exact', head: true })
      .ilike('assigned_to', email)
      .neq('status', 'Closed');
    hasActiveColdLeads = (count || 0) > 0;
  } catch {
    hasActiveColdLeads = false;
  }

  // 3. Re-evaluate eligibility strictly on the server
  const evalResult = evaluateAuthCleanupEligibility({
    authUser,
    studentRecords,
    registrationRecords: registrationRecords || [],
    certificateOutboxRows,
    legacyCertificates: legacyCertificates || [],
    teamMemberRow: teamMemberRow || null,
    hasActiveColdLeads
  });

  if (!evalResult.eligible) {
    await recordCleanupAudit(client, {
      existingLogId,
      authUserId,
      email,
      studentId: studentRecords[0]?.id || null,
      registrationId: registrationRecords?.[0]?.id || null,
      status: 'skipped',
      reason: evalResult.reason,
      errorMessage: evalResult.message,
      attempts: previousAttempts + 1,
      triggeredBy
    });

    return {
      success: false,
      status: 'skipped',
      reason: evalResult.reason,
      error: evalResult.message
    };
  }

  const details = evalResult.details;
  const linkedAuthStudentIds = studentRecords
    .filter((s) => s.auth_id === authUserId)
    .map((s) => s.id);

  // 4. DEFENSE-IN-DEPTH: Pre-unlink students.auth_id = NULL BEFORE deleting Auth user
  if (linkedAuthStudentIds.length > 0) {
    const { error: unlinkErr } = await client
      .from('students')
      .update({ auth_id: null, password: null })
      .in('id', linkedAuthStudentIds);

    if (unlinkErr) {
      await recordCleanupAudit(client, {
        existingLogId,
        authUserId,
        email,
        studentId: details.studentId,
        registrationId: details.registrationId,
        certificateId: details.certificateId,
        status: 'failed',
        reason: 'PRE_UNLINK_FAILED',
        errorMessage: `Failed to unlink students.auth_id before deletion: ${unlinkErr.message}`,
        attempts: previousAttempts + 1,
        triggeredBy
      });
      return {
        success: false,
        status: 'failed',
        error: `Safety abort: could not unlink student auth_id before Auth deletion (${unlinkErr.message}).`
      };
    }
  }

  // 5. Delete ONLY the Supabase Auth user
  const { error: deleteErr } = await client.auth.admin.deleteUser(authUserId);
  if (deleteErr) {
    // Rollback students.auth_id link so state stays consistent for safe retry
    if (linkedAuthStudentIds.length > 0) {
      await client
        .from('students')
        .update({ auth_id: authUserId })
        .in('id', linkedAuthStudentIds);
    }

    await recordCleanupAudit(client, {
      existingLogId,
      authUserId,
      email,
      studentId: details.studentId,
      registrationId: details.registrationId,
      certificateId: details.certificateId,
      status: 'failed',
      reason: 'AUTH_DELETE_FAILED',
      errorMessage: deleteErr.message || 'Supabase auth.admin.deleteUser failed',
      attempts: previousAttempts + 1,
      triggeredBy
    });

    return {
      success: false,
      status: 'failed',
      error: deleteErr.message || 'Failed to delete Supabase Auth account. Recorded for safe retry.'
    };
  }

  // 6. Record successful cleanup audit entry
  await recordCleanupAudit(client, {
    existingLogId,
    authUserId,
    email,
    studentId: details.studentId,
    registrationId: details.registrationId,
    certificateId: details.certificateId,
    status: 'deleted',
    reason: 'CLEANUP_COMPLETED',
    errorMessage: null,
    attempts: previousAttempts + 1,
    triggeredBy
  });

  return {
    success: true,
    status: 'deleted',
    authUserId,
    email,
    certificateId: details.certificateId,
    preservedStudentIds: linkedAuthStudentIds,
    message: `Removed Supabase Auth account for ${email}. Student, internship, submission, and certificate records preserved.`
  };
}
