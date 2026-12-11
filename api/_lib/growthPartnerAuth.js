import { supabaseAdmin } from './supabaseServer.js';
import { getProtectedAdminEmails } from './authCleanup.js';

export const PARTNER_STATUS = Object.freeze({
  PENDING: 'Pending',
  APPROVED: 'Approved',
  SUSPENDED: 'Suspended',
  REMOVED: 'Removed'
});

/**
 * Authoritatively resolves a user's Growth Partner role & approval status.
 * SECURITY: NEVER trusts user-editable `user_metadata` for authorization or approval!
 * Only server-controlled `app_metadata` and/or `public.growth_partners` table are trusted.
 */
export function resolveAuthoritativePartnerState(authUser, dbPartnerRow = null) {
  if (!authUser || !authUser.id) {
    return { isGrowthPartner: false, status: 'Unauthorized', isBanned: false };
  }

  const appMeta = authUser.app_metadata || {};
  const appRole = String(appMeta.role || '').trim().toLowerCase();
  const dbRole = String(dbPartnerRow?.role || '').trim().toLowerCase();

  const isGrowthPartner = appRole === 'growth_partner' || dbRole === 'growth_partner';
  if (!isGrowthPartner) {
    return { isGrowthPartner: false, status: 'Unauthorized', isBanned: false };
  }

  const bannedUntil = authUser.banned_until ? new Date(authUser.banned_until) : null;
  const isBanned = Boolean(bannedUntil && !Number.isNaN(bannedUntil.getTime()) && bannedUntil > new Date());

  // Priority: DB status (if present) -> server-only app_metadata.partner_status -> default Pending
  let status = String(dbPartnerRow?.status || appMeta.partner_status || PARTNER_STATUS.PENDING).trim();
  if (isBanned && status !== PARTNER_STATUS.REMOVED) {
    status = PARTNER_STATUS.SUSPENDED;
  }

  return { isGrowthPartner: true, status, isBanned };
}

/**
 * Best-effort sync to public.growth_partners (non-fatal if migration not yet applied).
 */
async function syncPartnerTableRow(client, payload) {
  try {
    await client.from('growth_partners').upsert(payload, { onConflict: 'email' });
  } catch {
    // Table may not exist yet before SQL migration is run; app_metadata remains authoritative
  }
}

async function fetchPartnerTableRowByAuthId(client, authId, email) {
  try {
    const { data, error } = await client
      .from('growth_partners')
      .select('*')
      .eq('auth_id', authId)
      .maybeSingle();
    if (!error && data) return data;

    if (email) {
      const { data: byEmail, error: emailErr } = await client
        .from('growth_partners')
        .select('*')
        .ilike('email', email)
        .maybeSingle();
      if (!emailErr && byEmail) return byEmail;
    }
  } catch {
    // Non-fatal if table does not exist yet
  }
  return null;
}

/**
 * Registers a new Growth Partner via Supabase Auth with server-controlled `app_metadata`.
 * Initial status is strictly `Pending`. Never stores plaintext passwords.
 */
export async function registerGrowthPartner(
  { fullName = '', college = '', phone = '', email = '', password = '' },
  client = supabaseAdmin
) {
  const cleanName = String(fullName || '').trim();
  const cleanCollege = String(college || '').trim();
  const cleanPhone = String(phone || '').trim();
  const phoneDigits = cleanPhone.replace(/\D/g, '');
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '');

  if (!cleanName) return { ok: false, statusCode: 400, error: 'Please enter your full name.' };
  if (!cleanCollege) return { ok: false, statusCode: 400, error: 'Please enter your college or institution.' };
  if (phoneDigits.length < 10) return { ok: false, statusCode: 400, error: 'Please enter a valid 10-digit mobile number.' };
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, statusCode: 400, error: 'Please enter a valid email address.' };
  }
  if (cleanPassword.length < 6) {
    return { ok: false, statusCode: 400, error: 'Password must be at least 6 characters.' };
  }

  const adminEmails = getProtectedAdminEmails();
  if (adminEmails.has(cleanEmail)) {
    return { ok: false, statusCode: 400, error: 'This email address cannot be registered as a Growth Partner.' };
  }

  const nowIso = new Date().toISOString();

  const { data, error } = await client.auth.admin.createUser({
    email: cleanEmail,
    password: cleanPassword,
    email_confirm: true,
    app_metadata: {
      role: 'growth_partner',
      partner_status: PARTNER_STATUS.PENDING
    },
    user_metadata: {
      full_name: cleanName,
      college: cleanCollege,
      phone: cleanPhone,
      registered_at: nowIso
    }
  });

  if (error) {
    if (/already|exists|registered/i.test(error.message || '')) {
      return {
        ok: false,
        statusCode: 409,
        error: 'An account with this email already exists. Please sign in or contact +91 8778317180.'
      };
    }
    return { ok: false, statusCode: 500, error: error.message || 'Registration failed.' };
  }

  const createdUser = data?.user;
  await syncPartnerTableRow(client, {
    auth_id: createdUser?.id || null,
    full_name: cleanName,
    college: cleanCollege,
    phone: cleanPhone,
    email: cleanEmail,
    role: 'growth_partner',
    status: PARTNER_STATUS.PENDING,
    created_at: nowIso,
    updated_at: nowIso
  });

  return {
    ok: true,
    statusCode: 200,
    partner: {
      id: createdUser?.id,
      fullName: cleanName,
      college: cleanCollege,
      phone: cleanPhone,
      email: cleanEmail,
      role: 'growth_partner',
      status: PARTNER_STATUS.PENDING
    }
  };
}

/**
 * Server-side Growth Partner session verifier for `/workspace/home` and protected APIs.
 * Validates Bearer JWT, checks authoritative `app_metadata` + `growth_partners` table,
 * and immediately blocks Pending, Suspended, Removed, Admin, or unauthorized users.
 */
export async function verifyGrowthPartnerSession(token, client = supabaseAdmin) {
  if (!token || typeof token !== 'string') {
    return {
      authorized: false,
      statusCode: 401,
      code: 'MISSING_TOKEN',
      error: 'Authentication required. Please sign in.'
    };
  }

  const { data: userRes, error: authErr } = await client.auth.getUser(token);
  if (authErr || !userRes?.user) {
    return {
      authorized: false,
      statusCode: 401,
      code: 'INVALID_SESSION',
      error: 'Your session has expired or is invalid. Please sign in again.'
    };
  }

  const authUser = userRes.user;
  const email = (authUser.email || '').trim().toLowerCase();

  // Strictly separate Admin accounts from Growth Partner workspace
  const adminEmails = getProtectedAdminEmails();
  if (adminEmails.has(email)) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'ADMIN_NOT_ALLOWED',
      error: 'This portal is exclusively for DAKH Growth Partners.'
    };
  }

  const dbRow = await fetchPartnerTableRowByAuthId(client, authUser.id, email);
  const state = resolveAuthoritativePartnerState(authUser, dbRow);

  if (!state.isGrowthPartner) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'UNAUTHORIZED_ROLE',
      error: 'Your account is not authorized as a DAKH Growth Partner.'
    };
  }

  if (state.status === PARTNER_STATUS.PENDING) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'PARTNER_PENDING',
      error: 'Your Growth Partner registration is pending approval. Please share your details on WhatsApp (+91 8778317180) so our team can verify and approve your access.'
    };
  }

  if (state.status === PARTNER_STATUS.SUSPENDED || state.isBanned) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'PARTNER_SUSPENDED',
      error: 'Your Growth Partner workspace access has been suspended. Please contact DAKH Admin (+91 8778317180).'
    };
  }

  if (state.status !== PARTNER_STATUS.APPROVED) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'PARTNER_NOT_APPROVED',
      error: 'Your Growth Partner account is not active.'
    };
  }

  return {
    authorized: true,
    statusCode: 200,
    partner: {
      id: authUser.id,
      email,
      fullName: dbRow?.full_name || authUser.user_metadata?.full_name || email,
      college: dbRow?.college || authUser.user_metadata?.college || '',
      phone: dbRow?.phone || authUser.user_metadata?.phone || '',
      role: 'growth_partner',
      status: PARTNER_STATUS.APPROVED
    }
  };
}

/**
 * Lists all registered Growth Partners for the Admin Dashboard.
 */
export async function listGrowthPartners(client = supabaseAdmin) {
  const allUsers = [];
  let page = 1;
  while (page <= 10) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const batch = data?.users || [];
    allUsers.push(...batch);
    if (batch.length < 1000) break;
    page += 1;
  }

  const dbRowsByEmail = new Map();
  try {
    const { data: dbRows } = await client.from('growth_partners').select('*');
    for (const r of dbRows || []) {
      if (r.email) dbRowsByEmail.set(r.email.trim().toLowerCase(), r);
    }
  } catch {
    // Table optional before SQL migration
  }

  const partners = [];
  for (const u of allUsers) {
    const email = (u.email || '').trim().toLowerCase();
    const dbRow = dbRowsByEmail.get(email) || null;
    const isPartner =
      String(u.app_metadata?.role || '').toLowerCase() === 'growth_partner' ||
      String(u.user_metadata?.role || '').toLowerCase() === 'growth_partner' ||
      Boolean(dbRow);

    if (!isPartner) continue;

    const state = resolveAuthoritativePartnerState(u, dbRow);
    // Legacy partner created before app_metadata migration: show as Pending until admin approves
    const effectiveStatus = state.isGrowthPartner
      ? state.status
      : PARTNER_STATUS.PENDING;

    partners.push({
      id: u.id,
      fullName: dbRow?.full_name || u.user_metadata?.full_name || u.email,
      college: dbRow?.college || u.user_metadata?.college || '—',
      phone: dbRow?.phone || u.user_metadata?.phone || '—',
      email: u.email || '',
      status: effectiveStatus,
      registeredAt: dbRow?.created_at || u.user_metadata?.registered_at || u.created_at,
      approvedAt: dbRow?.approved_at || u.app_metadata?.approved_at || null,
      suspendedAt: dbRow?.suspended_at || u.app_metadata?.suspended_at || null,
      lastSignInAt: u.last_sign_in_at || null
    });
  }

  partners.sort((a, b) => new Date(b.registeredAt || 0) - new Date(a.registeredAt || 0));
  return partners;
}

/**
 * Admin-only: Approve (or reactivate) a Growth Partner.
 * Sets tamper-proof `app_metadata.partner_status = 'Approved'` and lifts any Auth ban.
 */
export async function approveGrowthPartner(authUserId, adminEmail = 'admin', client = supabaseAdmin) {
  if (!authUserId) return { ok: false, statusCode: 400, error: 'Missing authUserId.' };

  const { data: userRes, error: getErr } = await client.auth.admin.getUserById(authUserId);
  if (getErr || !userRes?.user) {
    return { ok: false, statusCode: 404, error: 'Growth Partner account not found.' };
  }

  const target = userRes.user;
  const email = (target.email || '').trim().toLowerCase();
  if (getProtectedAdminEmails().has(email)) {
    return { ok: false, statusCode: 403, error: 'Cannot modify an Admin account from Growth Partners.' };
  }

  const existingApp = target.app_metadata || {};
  const existingUser = target.user_metadata || {};
  const dbRow = await fetchPartnerTableRowByAuthId(client, authUserId, email);
  const isPartner =
    String(existingApp.role || '').toLowerCase() === 'growth_partner' ||
    String(existingUser.role || '').toLowerCase() === 'growth_partner' ||
    Boolean(dbRow);

  if (!isPartner) {
    return { ok: false, statusCode: 400, error: 'Target account is not a Growth Partner.' };
  }

  const nowIso = new Date().toISOString();
  const { error: updErr } = await client.auth.admin.updateUserById(authUserId, {
    email_confirm: true,
    ban_duration: 'none',
    app_metadata: {
      ...existingApp,
      role: 'growth_partner',
      partner_status: PARTNER_STATUS.APPROVED,
      approved_at: nowIso,
      approved_by: adminEmail,
      suspended_at: null
    }
  });

  if (updErr) {
    return { ok: false, statusCode: 500, error: updErr.message || 'Failed to approve Growth Partner.' };
  }

  await syncPartnerTableRow(client, {
    auth_id: authUserId,
    full_name: existingUser.full_name || email,
    college: existingUser.college || '—',
    phone: existingUser.phone || '—',
    email,
    role: 'growth_partner',
    status: PARTNER_STATUS.APPROVED,
    approved_at: nowIso,
    approved_by: adminEmail,
    suspended_at: null,
    updated_at: nowIso
  });

  return {
    ok: true,
    statusCode: 200,
    message: `Approved Growth Partner ${existingUser.full_name || email}.`
  };
}

/**
 * Admin-only: Immediately suspend a Growth Partner and revoke workspace access.
 */
export async function suspendGrowthPartner(authUserId, adminEmail = 'admin', client = supabaseAdmin) {
  if (!authUserId) return { ok: false, statusCode: 400, error: 'Missing authUserId.' };

  const { data: userRes, error: getErr } = await client.auth.admin.getUserById(authUserId);
  if (getErr || !userRes?.user) {
    return { ok: false, statusCode: 404, error: 'Growth Partner account not found.' };
  }

  const target = userRes.user;
  const email = (target.email || '').trim().toLowerCase();
  if (getProtectedAdminEmails().has(email)) {
    return { ok: false, statusCode: 403, error: 'Cannot suspend an Admin account.' };
  }

  const existingApp = target.app_metadata || {};
  const existingUser = target.user_metadata || {};
  const nowIso = new Date().toISOString();

  const { error: updErr } = await client.auth.admin.updateUserById(authUserId, {
    ban_duration: '876000h', // Immediate Auth-level ban (100 years) until admin reactivates
    app_metadata: {
      ...existingApp,
      role: 'growth_partner',
      partner_status: PARTNER_STATUS.SUSPENDED,
      suspended_at: nowIso,
      suspended_by: adminEmail
    }
  });

  if (updErr) {
    return { ok: false, statusCode: 500, error: updErr.message || 'Failed to suspend Growth Partner.' };
  }

  await syncPartnerTableRow(client, {
    auth_id: authUserId,
    full_name: existingUser.full_name || email,
    college: existingUser.college || '—',
    phone: existingUser.phone || '—',
    email,
    role: 'growth_partner',
    status: PARTNER_STATUS.SUSPENDED,
    suspended_at: nowIso,
    suspended_by: adminEmail,
    updated_at: nowIso
  });

  return {
    ok: true,
    statusCode: 200,
    message: `Suspended Growth Partner ${existingUser.full_name || email}. Workspace access immediately revoked.`
  };
}

/**
 * Admin-only: Safe Growth Partner removal with dependency verification.
 * - Preserves referral history, earnings, payments, and student records.
 * - Does NOT delete the Auth account if the user holds another active platform role
 *   (Admin, team_members, or an active internship in students); instead revokes partner access.
 * - If no other active role exists, pre-unlinks auth_id references and deletes ONLY the Auth account.
 */
export async function removeGrowthPartnerSafely(authUserId, adminEmail = 'admin', client = supabaseAdmin) {
  if (!authUserId) return { ok: false, statusCode: 400, error: 'Missing authUserId.' };

  const { data: userRes, error: getErr } = await client.auth.admin.getUserById(authUserId);
  if (getErr || !userRes?.user) {
    return { ok: false, statusCode: 404, error: 'Growth Partner account not found.' };
  }

  const target = userRes.user;
  const email = (target.email || '').trim().toLowerCase();
  const existingApp = target.app_metadata || {};
  const existingUser = target.user_metadata || {};

  // 1. Strict guard: never delete Admin accounts
  if (getProtectedAdminEmails().has(email)) {
    return { ok: false, statusCode: 403, error: 'Forbidden: Admin accounts cannot be removed here.' };
  }

  const isPartner =
    String(existingApp.role || '').toLowerCase() === 'growth_partner' ||
    String(existingUser.role || '').toLowerCase() === 'growth_partner';
  if (!isPartner) {
    return { ok: false, statusCode: 403, error: 'Forbidden: Only Growth Partner accounts can be removed here.' };
  }

  // 2. Dependency check: does this user hold another active platform role or active internship?
  const [{ data: teamRow }, { data: activeStudents }] = await Promise.all([
    client.from('team_members').select('email, role').ilike('email', email).maybeSingle(),
    client
      .from('students')
      .select('id, status')
      .or(`auth_id.eq.${authUserId},email.ilike.${email}`)
      .eq('status', 'Active')
  ]);

  const hasOtherActiveRole = Boolean(teamRow) || (activeStudents || []).length > 0;
  const nowIso = new Date().toISOString();

  if (hasOtherActiveRole) {
    // Preserve Auth account for their other active role, but revoke Growth Partner access cleanly
    await client.auth.admin.updateUserById(authUserId, {
      app_metadata: {
        ...existingApp,
        role: teamRow ? String(teamRow.role || 'team').toLowerCase() : 'intern',
        partner_status: PARTNER_STATUS.REMOVED,
        removed_at: nowIso,
        removed_by: adminEmail
      }
    });

    await syncPartnerTableRow(client, {
      auth_id: authUserId,
      full_name: existingUser.full_name || email,
      college: existingUser.college || '—',
      phone: existingUser.phone || '—',
      email,
      role: 'growth_partner',
      status: PARTNER_STATUS.REMOVED,
      removed_at: nowIso,
      updated_at: nowIso
    });

    return {
      ok: true,
      statusCode: 200,
      authDeleted: false,
      message: `Revoked Growth Partner access for ${email}. Auth account preserved because user holds another active platform role/internship.`
    };
  }

  // 3. No other active role: pre-unlink auth_id on students & growth_partners to preserve all history
  await client.from('students').update({ auth_id: null }).eq('auth_id', authUserId);
  try {
    await client
      .from('growth_partners')
      .update({ auth_id: null, status: PARTNER_STATUS.REMOVED, removed_at: nowIso, updated_at: nowIso })
      .or(`auth_id.eq.${authUserId},email.ilike.${email}`);
  } catch {
    // Table optional before SQL migration
  }

  // 4. Delete ONLY the Supabase Auth account
  const { error: delErr } = await client.auth.admin.deleteUser(authUserId);
  if (delErr) {
    return {
      ok: false,
      statusCode: 500,
      error: delErr.message || 'Failed to delete Growth Partner from Supabase Auth.'
    };
  }

  return {
    ok: true,
    statusCode: 200,
    authDeleted: true,
    message: `Removed Growth Partner ${email} from Supabase Auth. Referral, earnings, and student history preserved.`
  };
}
