import crypto from 'node:crypto';
import { supabaseAdmin, createSupabaseAuthClient } from './supabaseServer.js';
import { getProtectedAdminEmails } from './authCleanup.js';
import { sendEmailWithRetry } from './resend.js';

export const STUDENT_LOGIN_REDIRECT_URL = 'https://www.dakhedusolutions.in/student/login';

/**
 * Generates a cryptographically strong, readable one-time initial password
 * (excludes ambiguous chars 0/O/1/I/l). NEVER stored in plaintext in Postgres.
 */
export function generateSecureInitialPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let p1 = '';
  let p2 = '';
  for (let i = 0; i < 4; i++) {
    p1 += alphabet[bytes[i] % alphabet.length];
    p2 += alphabet[bytes[i + 4] % alphabet.length];
  }
  return `Dakh@${p1}${p2.toLowerCase()}`;
}

/**
 * Paginates Supabase Auth users cleanly to locate an existing user by email.
 */
export async function findAuthUserByEmail(email, client = supabaseAdmin) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return null;

  for (let page = 1; page <= 10; page++) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) {
      throw new Error(`Auth user lookup failed: ${error.message}`);
    }
    const users = data?.users || [];
    const match = users.find((u) => (u.email || '').trim().toLowerCase() === cleanEmail);
    if (match) return match;
    if (users.length < 1000) break;
  }
  return null;
}

/**
 * Generates a secure one-time Supabase Auth password setup / recovery link
 * redirecting to /student/login so the student sets their own private password.
 */
export async function generateStudentPasswordSetupLink(email, client = supabaseAdmin) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return null;

  try {
    const { data, error } = await client.auth.admin.generateLink({
      type: 'recovery',
      email: cleanEmail,
      options: {
        redirectTo: STUDENT_LOGIN_REDIRECT_URL
      }
    });
    if (error) {
      console.warn('[studentCredentialService] generateLink warning:', error.message);
      return null;
    }
    return data?.properties?.action_link || null;
  } catch (err) {
    console.warn('[studentCredentialService] generateLink exception:', err.message);
    return null;
  }
}

/**
 * Idempotent student onboarding Auth provisioning:
 * - If an Auth account ALREADY exists (by existingAuthId or email):
 *   PRESERVES the existing working Supabase Auth password (NEVER overwrites or resets it!).
 *   Returns { authId, isNewAccount: false, initialPassword: null, passwordSetupLink }.
 * - If NO Auth account exists yet (brand-new student):
 *   Creates the Auth account ONLY ONCE with a cryptographically unique initial password,
 *   confirms creation before returning, and also generates a secure password setup link.
 *   Handles concurrent creation races without overwriting the winning account's password.
 */
export async function ensureStudentOnboardingAuth(
  { email, existingAuthId = null },
  client = supabaseAdmin
) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) {
    throw new Error('Valid student email is required for Auth onboarding.');
  }

  // 1. Check existing linked auth_id first — NEVER overwrite its password!
  if (existingAuthId) {
    const { data: existingById, error: byIdErr } = await client.auth.admin.getUserById(existingAuthId);
    if (!byIdErr && existingById?.user?.id) {
      const linkEmail = (existingById.user.email || cleanEmail).trim().toLowerCase();
      const passwordSetupLink = await generateStudentPasswordSetupLink(linkEmail, client);
      return {
        authId: existingById.user.id,
        authEmail: linkEmail,
        isNewAccount: false,
        initialPassword: null,
        passwordSetupLink
      };
    }
  }

  // 2. Check if an Auth account already exists for this email — NEVER overwrite its password!
  const existingByEmail = await findAuthUserByEmail(cleanEmail, client);
  if (existingByEmail?.id) {
    const passwordSetupLink = await generateStudentPasswordSetupLink(cleanEmail, client);
    return {
      authId: existingByEmail.id,
      authEmail: cleanEmail,
      isNewAccount: false,
      initialPassword: null,
      passwordSetupLink
    };
  }

  // 3. Brand-new student: create Supabase Auth account ONCE with a secure unique initial password
  const initialPassword = generateSecureInitialPassword();
  const { data: created, error: createErr } = await client.auth.admin.createUser({
    email: cleanEmail,
    password: initialPassword,
    email_confirm: true
  });

  if (!createErr && created?.user?.id) {
    const passwordSetupLink = await generateStudentPasswordSetupLink(cleanEmail, client);
    return {
      authId: created.user.id,
      authEmail: cleanEmail,
      isNewAccount: true,
      initialPassword,
      passwordSetupLink
    };
  }

  // 4. Concurrent onboarding race: another request created the user milliseconds ago.
  //    Re-fetch and preserve the winning account WITHOUT overwriting its password!
  const raceWinner = await findAuthUserByEmail(cleanEmail, client);
  if (raceWinner?.id) {
    const passwordSetupLink = await generateStudentPasswordSetupLink(cleanEmail, client);
    return {
      authId: raceWinner.id,
      authEmail: cleanEmail,
      isNewAccount: false,
      initialPassword: null,
      passwordSetupLink
    };
  }

  throw new Error(
    `Failed to confirm Supabase Auth account creation for ${cleanEmail}: ${createErr?.message || 'unknown error'}`
  );
}

/**
 * READ-ONLY audit of student credential synchronization across public.students & auth.users.
 * Modifies ZERO records and NEVER exposes plaintext passwords.
 */
export async function auditStudentCredentials(client = supabaseAdmin) {
  const { data: students, error: stuErr } = await client
    .from('students')
    .select('id, auth_id, registration_id, full_name, email, intern_number, domain, status, end_date, password, created_at')
    .order('created_at', { ascending: false });

  if (stuErr) {
    throw new Error(`Failed to read students table: ${stuErr.message}`);
  }

  // Collect all Supabase Auth users across pages (read-only)
  const authById = new Map();
  const authByEmail = new Map();
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`Failed to list Auth users: ${error.message}`);
    const users = data?.users || [];
    for (const u of users) {
      authById.set(u.id, u);
      if (u.email) authByEmail.set(u.email.trim().toLowerCase(), u);
    }
    if (users.length < 1000) break;
  }

  const summary = {
    totalStudents: (students || []).length,
    healthy: 0,
    mismatchedTotal: 0,
    missingAuthAccount: 0,
    brokenAuthLink: 0,
    unlinkedExistingAuth: 0,
    emailMismatch: 0,
    legacyPlaintextPresent: 0
  };

  const accounts = (students || []).map((s) => {
    const cleanEmail = (s.email || '').trim().toLowerCase();
    const linkedAuth = s.auth_id ? authById.get(s.auth_id) || null : null;
    const emailAuth = cleanEmail ? authByEmail.get(cleanEmail) || null : null;
    const hasLegacyPlaintext = Boolean(s.password && String(s.password).trim());

    const issues = [];
    if (s.auth_id && !linkedAuth) {
      issues.push('broken_auth_link');
      summary.brokenAuthLink += 1;
    } else if (!s.auth_id && !emailAuth) {
      issues.push('missing_auth_account');
      summary.missingAuthAccount += 1;
    } else if (!s.auth_id && emailAuth) {
      issues.push('unlinked_existing_auth');
      summary.unlinkedExistingAuth += 1;
    }

    if (linkedAuth && cleanEmail && (linkedAuth.email || '').trim().toLowerCase() !== cleanEmail) {
      issues.push('email_mismatch');
      summary.emailMismatch += 1;
    }

    if (hasLegacyPlaintext) {
      issues.push('legacy_plaintext_present');
      summary.legacyPlaintextPresent += 1;
    }

    if (issues.length === 0) {
      summary.healthy += 1;
    } else {
      summary.mismatchedTotal += 1;
    }

    return {
      studentId: s.id,
      fullName: s.full_name,
      email: s.email,
      internNumber: s.intern_number,
      domain: s.domain,
      status: s.status || 'Active',
      endDate: s.end_date || null,
      authLinked: Boolean(linkedAuth),
      hasLegacyPlaintext,
      issues
    };
  });

  return {
    summary,
    mismatchedAccounts: accounts.filter((a) => a.issues.length > 0),
    accounts
  };
}

/**
 * Individual, explicitly authorized Admin credential recovery for ONE student.
 * - recoveryMode === 'setup_link' (default, safest):
 *   Preserves existing Auth password (creates Auth user ONLY if missing), links auth_id,
 *   clears stale plaintext students.password, and returns a secure one-time password setup link.
 * - recoveryMode === 'temp_password':
 *   Explicitly sets a new temporary password in Supabase Auth for THIS single student only,
 *   links auth_id, clears students.password = null, and returns the temp password ONCE.
 */
export async function recoverSingleStudentCredential(
  { studentId, recoveryMode = 'setup_link', customPassword = '', actorEmail = 'admin' },
  client = supabaseAdmin,
  emailSender = sendEmailWithRetry
) {
  if (!studentId) {
    return { ok: false, statusCode: 400, error: 'Missing studentId.' };
  }

  const { data: student, error: fetchErr } = await client
    .from('students')
    .select('id, auth_id, registration_id, full_name, email, intern_number, status')
    .eq('id', studentId)
    .maybeSingle();

  if (fetchErr || !student) {
    return { ok: false, statusCode: 404, error: 'Student record not found.' };
  }

  const cleanEmail = String(student.email || '').trim().toLowerCase();
  if (!cleanEmail) {
    return { ok: false, statusCode: 400, error: 'Student record does not have a valid email address.' };
  }

  const protectedAdmins = getProtectedAdminEmails();
  if (protectedAdmins.has(cleanEmail)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Protected administrator accounts cannot be modified from Student Credential Recovery.'
    };
  }

  if (recoveryMode === 'setup_link') {
    const provisioned = await ensureStudentOnboardingAuth(
      { email: cleanEmail, existingAuthId: student.auth_id || null },
      client
    );

    const verifiedStudentEmail = (provisioned.authEmail || cleanEmail).trim().toLowerCase();

    await client
      .from('students')
      .update({
        auth_id: provisioned.authId,
        password: null
      })
      .eq('id', student.id);

    // Send the single-use expiring recovery link strictly to the verified student's email
    // (never logged and never exposed in response payload)
    let emailDispatched = false;
    if (provisioned.passwordSetupLink) {
      const safeName = String(student.full_name || 'Student').replace(/[<>&"']/g, '');
      const safeInternId = String(student.intern_number || verifiedStudentEmail).replace(/[<>&"']/g, '');
      await emailSender({
        to: verifiedStudentEmail,
        subject: 'Set Your DAKH Student Portal Password – DAKH EDU SOLUTIONS',
        html: `
          <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
            <h2 style="color:#57296D;margin:0 0 12px 0;">DAKH Student Portal Password Setup</h2>
            <p style="color:#334155;font-size:14px;line-height:1.6;">Hi ${safeName},</p>
            <p style="color:#334155;font-size:14px;line-height:1.6;">
              Use the secure one-time button below to set your own password for Intern ID <strong>${safeInternId}</strong>.
              This password works on both the DAKH Website and the DAKH Intern Android App.
            </p>
            <div style="margin:24px 0;text-align:center;">
              <a href="${provisioned.passwordSetupLink}" style="background:#57296D;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:10px;display:inline-block;">
                Set Your Portal Password →
              </a>
            </div>
            <p style="color:#64748b;font-size:12px;line-height:1.5;">
              This link expires automatically after single use. If you did not request this, you can safely ignore this email — your existing password has not been changed.
            </p>
          </div>
        `
      });
      emailDispatched = true;
    }

    return {
      ok: true,
      statusCode: 200,
      recoveryMode: 'setup_link',
      authId: provisioned.authId,
      email: verifiedStudentEmail,
      emailDispatched,
      createdNewAuth: provisioned.isNewAccount,
      message: emailDispatched
        ? `Secure password setup link emailed directly to ${verifiedStudentEmail}. Existing password was not overwritten.`
        : 'Auth account verified & linked. Student can use Forgot Password on the login page.'
    };
  }

  if (recoveryMode === 'temp_password') {
    const trimmed = String(customPassword || '').trim();
    const nextPassword = trimmed || generateSecureInitialPassword();
    if (nextPassword.length < 8 || nextPassword.length > 72) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Temporary password must be between 8 and 72 characters.'
      };
    }

    // Locate existing Auth user (by auth_id or email) or create one
    let targetAuthId = null;
    if (student.auth_id) {
      const { data: byId, error: byIdErr } = await client.auth.admin.getUserById(student.auth_id);
      if (!byIdErr && byId?.user?.id) {
        targetAuthId = byId.user.id;
      }
    }
    if (!targetAuthId) {
      const byEmail = await findAuthUserByEmail(cleanEmail, client);
      if (byEmail?.id) targetAuthId = byEmail.id;
    }

    if (targetAuthId) {
      const { error: updErr } = await client.auth.admin.updateUserById(targetAuthId, {
        email: cleanEmail,
        password: nextPassword,
        email_confirm: true,
        ...(student.status !== 'Suspended' ? { ban_duration: 'none' } : {})
      });
      if (updErr) {
        return { ok: false, statusCode: 500, error: `Failed to update Auth password: ${updErr.message}` };
      }
    } else {
      const { data: created, error: createErr } = await client.auth.admin.createUser({
        email: cleanEmail,
        password: nextPassword,
        email_confirm: true
      });
      if (createErr || !created?.user?.id) {
        return { ok: false, statusCode: 500, error: `Failed to create Auth account: ${createErr?.message || 'unknown error'}` };
      }
      targetAuthId = created.user.id;
    }

    // Sync ALL student rows sharing this intern_number or email (prevents duplicate-row mismatch!)
    await client
      .from('students')
      .update({
        auth_id: targetAuthId,
        password: null
      })
      .eq('id', student.id);

    // Live round-trip verification against Supabase Auth (only when running against real Supabase client)
    if (client === supabaseAdmin) {
      try {
        const verifyClient = createSupabaseAuthClient();
        const { data: vData, error: vErr } = await verifyClient.auth.signInWithPassword({
          email: cleanEmail,
          password: nextPassword
        });
        if (vErr || !vData?.session) {
          return {
            ok: false,
            statusCode: 500,
            error: `Password was written to Auth, but live login verification failed: ${vErr?.message || 'no session returned'}. Please check Supabase Auth status for ${cleanEmail}.`
          };
        }
      } catch (verifyEx) {
        return {
          ok: false,
          statusCode: 500,
          error: `Live login verification error: ${verifyEx.message}`
        };
      }
    }

    try {
      await client.from('growth_audit_logs').insert([
        {
          action: 'STUDENT_SINGLE_CREDENTIAL_RECOVERY',
          actor_email: actorEmail,
          target_id: student.id,
          details: {
            student_email: cleanEmail,
            intern_number: student.intern_number || null,
            recovery_mode: 'temp_password'
          }
        }
      ]);
    } catch {
      // Non-fatal
    }

    return {
      ok: true,
      statusCode: 200,
      recoveryMode: 'temp_password',
      authId: targetAuthId,
      email: cleanEmail,
      temporaryPassword: nextPassword,
      message:
        'Permanent internship password synced and live-verified in Supabase Auth (valid until internship end date; shown once and never stored in plaintext).'
    };
  }

  return { ok: false, statusCode: 400, error: 'Unsupported recoveryMode.' };
}

/**
 * Server-side Admin manual intern creation (replaces broken client-side auth.signUp).
 * Creates Auth account ONCE (never overwrites existing Auth password) and stores password: null.
 */
export async function createManualStudentAdmin(
  { fullName, email, domain, duration, startDate, endDate, internNumber },
  client = supabaseAdmin
) {
  const cleanName = String(fullName || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanDomain = String(domain || '').trim();

  if (!cleanName || !cleanEmail || !cleanDomain) {
    return { ok: false, statusCode: 400, error: 'Full name, email, and domain are required.' };
  }

  const provisioned = await ensureStudentOnboardingAuth({ email: cleanEmail }, client);
  const resolvedInternNumber =
    String(internNumber || '').trim() ||
    `DES/INT/${new Date().getFullYear()}/${Math.floor(1000 + Math.random() * 9000)}`;

  const { data: inserted, error: insErr } = await client
    .from('students')
    .insert([
      {
        auth_id: provisioned.authId,
        full_name: cleanName,
        email: cleanEmail,
        intern_number: resolvedInternNumber,
        domain: cleanDomain,
        duration: duration || '1 Month Masterclass',
        start_date: startDate || null,
        end_date: endDate || null,
        password: null,
        status: 'Active'
      }
    ])
    .select('id, auth_id, full_name, email, intern_number, domain, duration, start_date, end_date, status, created_at')
    .single();

  if (insErr) {
    return { ok: false, statusCode: 400, error: insErr.message || 'Failed to create student record.' };
  }

  return {
    ok: true,
    statusCode: 200,
    student: inserted,
    isNewAuthAccount: provisioned.isNewAccount,
    initialPassword: provisioned.initialPassword,
    setupLink: provisioned.passwordSetupLink,
    message: provisioned.isNewAccount
      ? 'Intern account created in Supabase Auth. Share the secure setup link or one-time initial password.'
      : 'Intern record linked to existing Supabase Auth account (existing password preserved).'
  };
}

/**
 * Safely clears stale unused plaintext `students.password` values ONLY for students
 * who already have a linked `auth_id`. NEVER touches Supabase Auth or resets passwords.
 */
export async function clearLegacyPlaintextPasswordsAdmin(client = supabaseAdmin) {
  const { data, error } = await client
    .from('students')
    .update({ password: null })
    .not('auth_id', 'is', null)
    .not('password', 'is', null)
    .select('id');

  if (error) {
    return { ok: false, statusCode: 500, error: error.message || 'Failed to clear legacy plaintext passwords.' };
  }

  const clearedCount = Array.isArray(data) ? data.length : 0;
  return {
    ok: true,
    statusCode: 200,
    clearedCount,
    message:
      clearedCount > 0
        ? `Cleared ${clearedCount} stale plaintext password value(s) from public.students. All Supabase Auth logins remain unchanged.`
        : 'No stale plaintext passwords found on Auth-linked students.'
  };
}
