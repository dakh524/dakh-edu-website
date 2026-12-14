import crypto from 'node:crypto';
import { supabaseAdmin } from './supabaseServer.js';
import { getProtectedAdminEmails } from './authCleanup.js';

export const PARTNER_STATUS = Object.freeze({
  PENDING: 'Pending',
  APPROVED: 'Approved',
  SUSPENDED: 'Suspended',
  REMOVED: 'Removed'
});

export const WORKSPACE_ROLES = Object.freeze({
  PARTNER: 'growth_partner',
  ASSOCIATE: 'growth_associate',
  MANAGER: 'growth_manager'
});

export function generateShortCode(prefix) {
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${token}`;
}

export function isWorkspaceRole(role) {
  const r = String(role || '').trim().toLowerCase();
  return (
    r === WORKSPACE_ROLES.PARTNER ||
    r === WORKSPACE_ROLES.ASSOCIATE ||
    r === WORKSPACE_ROLES.MANAGER
  );
}

/**
 * Authoritatively resolves a user's Growth Partner / Associate role & approval status.
 * SECURITY: NEVER trusts user-editable `user_metadata` for authorization or approval!
 * Only server-controlled `app_metadata` and/or `public.growth_partners` table are trusted.
 */
export function resolveAuthoritativePartnerState(authUser, dbPartnerRow = null) {
  if (!authUser || !authUser.id) {
    return { isWorkspaceUser: false, isGrowthPartner: false, role: null, status: 'Unauthorized', isBanned: false };
  }

  const appMeta = authUser.app_metadata || {};
  const appRole = String(appMeta.role || '').trim().toLowerCase();
  const dbRole = String(dbPartnerRow?.role || '').trim().toLowerCase();

  const resolvedRole = isWorkspaceRole(dbRole)
    ? dbRole
    : isWorkspaceRole(appRole)
      ? appRole
      : null;

  if (!resolvedRole) {
    return { isWorkspaceUser: false, isGrowthPartner: false, role: null, status: 'Unauthorized', isBanned: false };
  }

  const bannedUntil = authUser.banned_until ? new Date(authUser.banned_until) : null;
  const isBanned = Boolean(bannedUntil && !Number.isNaN(bannedUntil.getTime()) && bannedUntil > new Date());

  let status = String(dbPartnerRow?.status || appMeta.partner_status || PARTNER_STATUS.PENDING).trim();
  if (isBanned && status !== PARTNER_STATUS.REMOVED) {
    status = PARTNER_STATUS.SUSPENDED;
  }

  return {
    isWorkspaceUser: true,
    isGrowthPartner: resolvedRole === WORKSPACE_ROLES.PARTNER,
    isGrowthAssociate: resolvedRole === WORKSPACE_ROLES.ASSOCIATE,
    isGrowthManager: resolvedRole === WORKSPACE_ROLES.MANAGER,
    role: resolvedRole,
    status,
    isBanned
  };
}

/**
 * Best-effort sync to public.growth_partners (non-fatal if migration not yet applied).
 */
export async function syncPartnerTableRow(client, payload) {
  try {
    const { data, error } = await client
      .from('growth_partners')
      .upsert(payload, { onConflict: 'email' })
      .select('*')
      .maybeSingle();
    if (!error && data) return data;
  } catch {
    // Table may not exist yet before SQL migration is run; app_metadata remains authoritative
  }
  return null;
}

export async function fetchPartnerTableRowByAuthId(client, authId, email) {
  try {
    if (authId) {
      const { data, error } = await client
        .from('growth_partners')
        .select('*')
        .eq('auth_id', authId)
        .maybeSingle();
      if (!error && data) return data;
    }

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
 * Finds an Approved Growth Partner by their team_invite_code (for Growth Associate signup).
 */
async function findParentPartnerByInviteCode(client, inviteCode) {
  const cleanInvite = String(inviteCode || '').trim().toUpperCase();
  if (!cleanInvite) return null;

  try {
    const { data, error } = await client
      .from('growth_partners')
      .select('*')
      .eq('team_invite_code', cleanInvite)
      .eq('role', WORKSPACE_ROLES.PARTNER)
      .eq('status', PARTNER_STATUS.APPROVED)
      .maybeSingle();
    if (!error && data) return data;
  } catch {
    // Fallback to auth.users scan if table not created yet
  }

  try {
    const { data: listData } = await client.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const match = (listData?.users || []).find(
      (u) =>
        String(u.app_metadata?.team_invite_code || '').toUpperCase() === cleanInvite &&
        String(u.app_metadata?.role || '').toLowerCase() === WORKSPACE_ROLES.PARTNER &&
        String(u.app_metadata?.partner_status || '') === PARTNER_STATUS.APPROVED
    );
    if (match) {
      return {
        id: null,
        auth_id: match.id,
        full_name: match.user_metadata?.full_name || match.email,
        email: match.email,
        team_invite_code: cleanInvite
      };
    }
  } catch {
    // ignore
  }

  return null;
}

/**
 * Registers a new Growth Partner OR Growth Associate (when inviteCode is provided).
 * Initial status is strictly `Pending`. Never stores plaintext passwords.
 */
export async function registerGrowthPartner(
  { fullName = '', college = '', phone = '', email = '', password = '', upiId = '', inviteCode = '' },
  client = supabaseAdmin
) {
  const cleanName = String(fullName || '').trim();
  const cleanCollege = String(college || '').trim();
  const cleanPhone = String(phone || '').trim();
  const phoneDigits = cleanPhone.replace(/\D/g, '');
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '');
  const cleanUpi = String(upiId || '').trim();
  const cleanInvite = String(inviteCode || '').trim().toUpperCase();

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
    return { ok: false, statusCode: 400, error: 'This email address cannot be registered here.' };
  }

  // If inviteCode is supplied, register as a single-level Growth Associate under that Approved Growth Partner
  let targetRole = WORKSPACE_ROLES.PARTNER;
  let parentPartner = null;
  if (cleanInvite) {
    parentPartner = await findParentPartnerByInviteCode(client, cleanInvite);
    if (!parentPartner) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Invalid or inactive Growth Partner team invite code. Please check with your Growth Partner.'
      };
    }
    if ((parentPartner.email || '').trim().toLowerCase() === cleanEmail) {
      return {
        ok: false,
        statusCode: 400,
        error: 'A Growth Partner cannot invite themselves as a Growth Associate.'
      };
    }
    targetRole = WORKSPACE_ROLES.ASSOCIATE;
  }

  const nowIso = new Date().toISOString();
  const partnerCode = generateShortCode(targetRole === WORKSPACE_ROLES.ASSOCIATE ? 'DKGA' : 'DKGP');
  const teamInviteCode = targetRole === WORKSPACE_ROLES.PARTNER ? generateShortCode('TEAM') : null;

  const { data, error } = await client.auth.admin.createUser({
    email: cleanEmail,
    password: cleanPassword,
    email_confirm: true,
    app_metadata: {
      role: targetRole,
      partner_status: PARTNER_STATUS.PENDING,
      partner_code: partnerCode,
      ...(teamInviteCode ? { team_invite_code: teamInviteCode } : {}),
      ...(parentPartner?.id ? { parent_partner_id: parentPartner.id } : {}),
      ...(parentPartner?.auth_id ? { parent_partner_auth_id: parentPartner.auth_id } : {})
    },
    user_metadata: {
      full_name: cleanName,
      college: cleanCollege,
      phone: cleanPhone,
      ...(cleanUpi ? { upi_id: cleanUpi } : {}),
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
    role: targetRole,
    status: PARTNER_STATUS.PENDING,
    partner_code: partnerCode,
    referral_code: partnerCode,
    team_invite_code: teamInviteCode,
    parent_partner_id: parentPartner?.id || null,
    upi_id: cleanUpi || null,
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
      role: targetRole,
      partnerCode,
      teamInviteCode,
      parentPartnerName: parentPartner?.full_name || null,
      status: PARTNER_STATUS.PENDING
    }
  };
}

/**
 * Server-side session verifier for Growth Partners & Growth Associates.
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

  const adminEmails = getProtectedAdminEmails();
  if (adminEmails.has(email)) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'ADMIN_NOT_ALLOWED',
      error: 'This portal is exclusively for DAKH Growth Partners and Growth Associates.'
    };
  }

  const dbRow = await fetchPartnerTableRowByAuthId(client, authUser.id, email);
  const state = resolveAuthoritativePartnerState(authUser, dbRow);

  if (!state.isWorkspaceUser) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'UNAUTHORIZED_ROLE',
      error: 'Your account is not authorized to access DAKH Growth Workspace.'
    };
  }

  if (state.status === PARTNER_STATUS.PENDING) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'PARTNER_PENDING',
      error: 'Your registration is pending approval. Please share your details on WhatsApp (+91 8778317180) so our team can verify and approve your access.'
    };
  }

  if (state.status === PARTNER_STATUS.SUSPENDED || state.isBanned) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'PARTNER_SUSPENDED',
      error: 'Your workspace access has been suspended. Please contact DAKH Admin (+91 8778317180).'
    };
  }

  if (state.status !== PARTNER_STATUS.APPROVED) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'PARTNER_NOT_APPROVED',
      error: 'Your workspace account is not active.'
    };
  }

  // Ensure partner_code & team_invite_code exist for approved users
  const partnerCode =
    dbRow?.partner_code ||
    dbRow?.referral_code ||
    authUser.app_metadata?.partner_code ||
    generateShortCode(
      state.role === WORKSPACE_ROLES.ASSOCIATE
        ? 'DKGA'
        : state.role === WORKSPACE_ROLES.MANAGER
          ? 'DKGM'
          : 'DKGP'
    );

  const teamInviteCode =
    state.role === WORKSPACE_ROLES.PARTNER
      ? dbRow?.team_invite_code || authUser.app_metadata?.team_invite_code || generateShortCode('TEAM')
      : null;

  return {
    authorized: true,
    statusCode: 200,
    partner: {
      id: authUser.id,
      dbId: dbRow?.id || null,
      email,
      fullName: dbRow?.full_name || authUser.user_metadata?.full_name || email,
      college: dbRow?.college || authUser.user_metadata?.college || '',
      phone: dbRow?.phone || authUser.user_metadata?.phone || '',
      upiId: dbRow?.upi_id || authUser.user_metadata?.upi_id || '',
      role: state.role,
      partnerCode,
      referralCode: partnerCode,
      teamInviteCode,
      parentPartnerId: dbRow?.parent_partner_id || authUser.app_metadata?.parent_partner_id || null,
      managerId: dbRow?.manager_id || authUser.app_metadata?.manager_id || null,
      mustChangePassword: Boolean(authUser.app_metadata?.must_change_password),
      status: PARTNER_STATUS.APPROVED
    }
  };
}

/**
 * Server-side verifier for DAKH Workspace Admin (/workspace/admin).
 * Enforces verified JWT identity + server-controlled admin authorization:
 * - Protected super-admin emails (server env/allowlist), OR
 * - Server-only app_metadata.role in ['admin', 'superadmin', 'ceo_admin'], OR
 * - Verified public.team_members record with role in ['Admin', 'SuperAdmin'].
 * NEVER trusts user-editable user_metadata.
 */
export async function verifyWorkspaceAdminSession(token, client = supabaseAdmin) {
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

  const bannedUntil = authUser.banned_until ? new Date(authUser.banned_until) : null;
  if (bannedUntil && !Number.isNaN(bannedUntil.getTime()) && bannedUntil > new Date()) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'ACCOUNT_SUSPENDED',
      error: 'This account is suspended.'
    };
  }

  const adminEmails = getProtectedAdminEmails();
  const isProtectedAdmin = Boolean(email && adminEmails.has(email));

  const appRole = String(authUser.app_metadata?.role || '').trim().toLowerCase();
  const hasServerAdminRole = ['admin', 'superadmin', 'ceo_admin'].includes(appRole);

  let teamAdminRole = null;
  if (!isProtectedAdmin && !hasServerAdminRole && email) {
    try {
      const { data: teamRow } = await client
        .from('team_members')
        .select('role, name')
        .ilike('email', email)
        .maybeSingle();
      if (teamRow && ['Admin', 'SuperAdmin'].includes(String(teamRow.role || '').trim())) {
        teamAdminRole = String(teamRow.role).trim();
      }
    } catch {
      // Non-fatal if team_members unavailable
    }
  }

  if (!isProtectedAdmin && !hasServerAdminRole && !teamAdminRole) {
    return {
      authorized: false,
      statusCode: 403,
      code: 'ADMIN_REQUIRED',
      error: 'Forbidden: Administrator authorization is required to access Workspace Admin.'
    };
  }

  const resolvedRole =
    isProtectedAdmin || appRole === 'superadmin' || appRole === 'ceo_admin' || teamAdminRole === 'SuperAdmin'
      ? 'SuperAdmin'
      : 'Admin';

  return {
    authorized: true,
    statusCode: 200,
    isAdmin: true,
    workspaceTarget: '/workspace/admin',
    admin: {
      id: authUser.id,
      email,
      fullName:
        authUser.user_metadata?.full_name ||
        (email === 'ceo@dakhedusolutions.in' ? 'DAKH CEO Admin' : 'DAKH Admin'),
      role: resolvedRole,
      isSuperAdmin: resolvedRole === 'SuperAdmin'
    }
  };
}

/**
 * Unified server-side session resolver for /workspace login:
 * - Authorized CEO / Admin -> /workspace/admin
 * - Approved Growth Partner / Associate / Manager -> /workspace/home
 * - Pending / Suspended / Unauthorized -> blocked with explicit error
 */
export async function verifyWorkspaceSession(token, client = supabaseAdmin) {
  const adminCheck = await verifyWorkspaceAdminSession(token, client);
  if (adminCheck.authorized) {
    return adminCheck;
  }

  if (adminCheck.statusCode === 401 || adminCheck.code === 'ACCOUNT_SUSPENDED') {
    return adminCheck;
  }

  const partnerCheck = await verifyGrowthPartnerSession(token, client);
  if (partnerCheck.authorized) {
    return {
      ...partnerCheck,
      isAdmin: false,
      workspaceTarget: '/workspace/home'
    };
  }

  return partnerCheck;
}

/**
 * Lists all registered Growth Partners & Growth Associates for Admin Dashboard.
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
  const dbRowsById = new Map();
  try {
    const { data: dbRows } = await client.from('growth_partners').select('*');
    for (const r of dbRows || []) {
      if (r.email) dbRowsByEmail.set(r.email.trim().toLowerCase(), r);
      if (r.id) dbRowsById.set(r.id, r);
    }
  } catch {
    // Table optional before SQL migration
  }

  const partners = [];
  for (const u of allUsers) {
    const email = (u.email || '').trim().toLowerCase();
    const dbRow = dbRowsByEmail.get(email) || null;
    const isPartner =
      isWorkspaceRole(u.app_metadata?.role) ||
      isWorkspaceRole(u.user_metadata?.role) ||
      Boolean(dbRow);

    if (!isPartner) continue;

    const state = resolveAuthoritativePartnerState(u, dbRow);
    const effectiveRole = state.role || WORKSPACE_ROLES.PARTNER;
    const effectiveStatus = state.isWorkspaceUser ? state.status : PARTNER_STATUS.PENDING;
    const parentRow = dbRow?.parent_partner_id ? dbRowsById.get(dbRow.parent_partner_id) : null;
    const managerRow = dbRow?.manager_id ? dbRowsById.get(dbRow.manager_id) : null;

    partners.push({
      id: u.id,
      dbId: dbRow?.id || null,
      fullName: dbRow?.full_name || u.user_metadata?.full_name || u.email,
      college: dbRow?.college || u.user_metadata?.college || '—',
      phone: dbRow?.phone || u.user_metadata?.phone || '—',
      email: u.email || '',
      role: effectiveRole,
      partnerCode: dbRow?.partner_code || u.app_metadata?.partner_code || null,
      teamInviteCode:
        effectiveRole === WORKSPACE_ROLES.PARTNER
          ? dbRow?.team_invite_code || u.app_metadata?.team_invite_code || null
          : null,
      parentPartnerId: dbRow?.parent_partner_id || u.app_metadata?.parent_partner_id || null,
      parentPartnerName: parentRow?.full_name || null,
      managerId: dbRow?.manager_id || u.app_metadata?.manager_id || null,
      managerName: managerRow?.full_name || null,
      upiId: dbRow?.upi_id || u.user_metadata?.upi_id || null,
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
 * Admin-only: Approve (or reactivate) a Growth Partner or Growth Associate.
 * Generates guaranteed unique partner_code & team_invite_code (for partners).
 */
export async function approveGrowthPartner(authUserId, adminEmail = 'admin', client = supabaseAdmin) {
  if (!authUserId) return { ok: false, statusCode: 400, error: 'Missing authUserId.' };

  const { data: userRes, error: getErr } = await client.auth.admin.getUserById(authUserId);
  if (getErr || !userRes?.user) {
    return { ok: false, statusCode: 404, error: 'Partner account not found.' };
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
    isWorkspaceRole(existingApp.role) ||
    isWorkspaceRole(existingUser.role) ||
    Boolean(dbRow);

  if (!isPartner) {
    return { ok: false, statusCode: 400, error: 'Target account is not a Growth Partner or Growth Associate.' };
  }

  const resolvedRole = isWorkspaceRole(dbRow?.role)
    ? dbRow.role
    : isWorkspaceRole(existingApp.role)
      ? existingApp.role
      : WORKSPACE_ROLES.PARTNER;

  const partnerCode =
    dbRow?.partner_code ||
    existingApp.partner_code ||
    generateShortCode(resolvedRole === WORKSPACE_ROLES.ASSOCIATE ? 'DKGA' : 'DKGP');

  const teamInviteCode =
    resolvedRole === WORKSPACE_ROLES.PARTNER
      ? dbRow?.team_invite_code || existingApp.team_invite_code || generateShortCode('TEAM')
      : null;

  const nowIso = new Date().toISOString();
  const { error: updErr } = await client.auth.admin.updateUserById(authUserId, {
    email_confirm: true,
    ban_duration: 'none',
    app_metadata: {
      ...existingApp,
      role: resolvedRole,
      partner_status: PARTNER_STATUS.APPROVED,
      partner_code: partnerCode,
      ...(teamInviteCode ? { team_invite_code: teamInviteCode } : {}),
      approved_at: nowIso,
      approved_by: adminEmail,
      suspended_at: null
    }
  });

  if (updErr) {
    return { ok: false, statusCode: 500, error: updErr.message || 'Failed to approve account.' };
  }

  await syncPartnerTableRow(client, {
    auth_id: authUserId,
    full_name: dbRow?.full_name || existingUser.full_name || email,
    college: dbRow?.college || existingUser.college || '—',
    phone: dbRow?.phone || existingUser.phone || '—',
    email,
    role: resolvedRole,
    status: PARTNER_STATUS.APPROVED,
    partner_code: partnerCode,
    referral_code: partnerCode,
    team_invite_code: teamInviteCode,
    parent_partner_id: dbRow?.parent_partner_id || existingApp.parent_partner_id || null,
    approved_at: nowIso,
    approved_by: adminEmail,
    suspended_at: null,
    updated_at: nowIso
  });

  const label = resolvedRole === WORKSPACE_ROLES.ASSOCIATE ? 'Growth Associate' : 'Growth Partner';
  return {
    ok: true,
    statusCode: 200,
    partnerCode,
    teamInviteCode,
    message: `Approved ${label} ${dbRow?.full_name || existingUser.full_name || email} (${partnerCode}).`
  };
}

/**
 * Admin-only: Immediately suspend a Growth Partner or Associate and revoke workspace access.
 */
export async function suspendGrowthPartner(authUserId, adminEmail = 'admin', client = supabaseAdmin) {
  if (!authUserId) return { ok: false, statusCode: 400, error: 'Missing authUserId.' };

  const { data: userRes, error: getErr } = await client.auth.admin.getUserById(authUserId);
  if (getErr || !userRes?.user) {
    return { ok: false, statusCode: 404, error: 'Partner account not found.' };
  }

  const target = userRes.user;
  const email = (target.email || '').trim().toLowerCase();
  if (getProtectedAdminEmails().has(email)) {
    return { ok: false, statusCode: 403, error: 'Cannot suspend an Admin account.' };
  }

  const existingApp = target.app_metadata || {};
  const existingUser = target.user_metadata || {};
  const dbRow = await fetchPartnerTableRowByAuthId(client, authUserId, email);
  const resolvedRole = isWorkspaceRole(dbRow?.role)
    ? dbRow.role
    : isWorkspaceRole(existingApp.role)
      ? existingApp.role
      : WORKSPACE_ROLES.PARTNER;

  const nowIso = new Date().toISOString();

  const { error: updErr } = await client.auth.admin.updateUserById(authUserId, {
    ban_duration: '876000h',
    app_metadata: {
      ...existingApp,
      role: resolvedRole,
      partner_status: PARTNER_STATUS.SUSPENDED,
      suspended_at: nowIso,
      suspended_by: adminEmail
    }
  });

  if (updErr) {
    return { ok: false, statusCode: 500, error: updErr.message || 'Failed to suspend account.' };
  }

  await syncPartnerTableRow(client, {
    auth_id: authUserId,
    full_name: dbRow?.full_name || existingUser.full_name || email,
    college: dbRow?.college || existingUser.college || '—',
    phone: dbRow?.phone || existingUser.phone || '—',
    email,
    role: resolvedRole,
    status: PARTNER_STATUS.SUSPENDED,
    suspended_at: nowIso,
    suspended_by: adminEmail,
    updated_at: nowIso
  });

  return {
    ok: true,
    statusCode: 200,
    message: `Suspended ${dbRow?.full_name || existingUser.full_name || email}. Workspace access immediately revoked.`
  };
}

/**
 * Admin-only: Safe Growth Partner / Associate removal with dependency verification.
 * Preserves referral history, earnings, payments, and student records.
 * Does NOT delete Auth account if user holds another active platform role/internship.
 */
export async function removeGrowthPartnerSafely(authUserId, adminEmail = 'admin', client = supabaseAdmin) {
  if (!authUserId) return { ok: false, statusCode: 400, error: 'Missing authUserId.' };

  const { data: userRes, error: getErr } = await client.auth.admin.getUserById(authUserId);
  if (getErr || !userRes?.user) {
    return { ok: false, statusCode: 404, error: 'Partner account not found.' };
  }

  const target = userRes.user;
  const email = (target.email || '').trim().toLowerCase();
  const existingApp = target.app_metadata || {};
  const existingUser = target.user_metadata || {};
  const dbRow = await fetchPartnerTableRowByAuthId(client, authUserId, email);

  if (getProtectedAdminEmails().has(email)) {
    return { ok: false, statusCode: 403, error: 'Forbidden: Admin accounts cannot be removed here.' };
  }

  const isPartner =
    isWorkspaceRole(existingApp.role) ||
    isWorkspaceRole(existingUser.role) ||
    Boolean(dbRow);
  if (!isPartner) {
    return { ok: false, statusCode: 403, error: 'Forbidden: Only Growth Partner / Associate accounts can be removed here.' };
  }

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
      full_name: dbRow?.full_name || existingUser.full_name || email,
      college: dbRow?.college || existingUser.college || '—',
      phone: dbRow?.phone || existingUser.phone || '—',
      email,
      role: dbRow?.role || WORKSPACE_ROLES.PARTNER,
      status: PARTNER_STATUS.REMOVED,
      removed_at: nowIso,
      updated_at: nowIso
    });

    return {
      ok: true,
      statusCode: 200,
      authDeleted: false,
      message: `Revoked partner access for ${email}. Auth account preserved because user holds another active platform role/internship.`
    };
  }

  await client.from('students').update({ auth_id: null }).eq('auth_id', authUserId);
  try {
    await client
      .from('growth_partners')
      .update({ auth_id: null, status: PARTNER_STATUS.REMOVED, removed_at: nowIso, updated_at: nowIso })
      .or(`auth_id.eq.${authUserId},email.ilike.${email}`);
  } catch {
    // Table optional before SQL migration
  }

  const { error: delErr } = await client.auth.admin.deleteUser(authUserId);
  if (delErr) {
    return {
      ok: false,
      statusCode: 500,
      error: delErr.message || 'Failed to delete account from Supabase Auth.'
    };
  }

  return {
    ok: true,
    statusCode: 200,
    authDeleted: true,
    message: `Removed ${email} from Supabase Auth. Referral, earnings, and student history preserved.`
  };
}

/**
 * Generates a readable high-entropy temporary password (e.g. DAKH-7K4M-9P2X).
 * Excludes visually ambiguous characters (0, O, 1, I, l).
 */
export function generateReadableTemporaryPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i++) {
    part1 += alphabet[bytes[i] % alphabet.length];
    part2 += alphabet[bytes[i + 4] % alphabet.length];
  }
  return `DAKH-${part1}-${part2}`;
}

/**
 * Admin-only: Sets a temporary password in Supabase Auth (bcrypt hashed; NEVER stored in plaintext)
 * and marks app_metadata.must_change_password = true so the partner is prompted to set their own
 * password right after signing in.
 */
export async function setPartnerTemporaryPasswordAdmin(
  { authUserId, temporaryPassword = '', actorEmail = 'admin' },
  client = supabaseAdmin
) {
  if (!authUserId) {
    return { ok: false, statusCode: 400, error: 'Missing partner authUserId.' };
  }

  const { data: userData, error: fetchErr } = await client.auth.admin.getUserById(authUserId);
  const targetUser = userData?.user;
  if (fetchErr || !targetUser) {
    return { ok: false, statusCode: 404, error: 'Partner auth account not found.' };
  }

  const email = (targetUser.email || '').trim().toLowerCase();
  const protectedAdmins = getProtectedAdminEmails();
  if (protectedAdmins.has(email)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Protected administrator passwords cannot be changed from Partner Management.'
    };
  }

  const trimmedInput = String(temporaryPassword || '').trim();
  const finalTempPassword = trimmedInput || generateReadableTemporaryPassword();

  if (finalTempPassword.length < 8 || finalTempPassword.length > 72) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Temporary password must be between 8 and 72 characters.'
    };
  }

  const nowIso = new Date().toISOString();
  const existingAppMeta = targetUser.app_metadata || {};

  const { error: updateErr } = await client.auth.admin.updateUserById(authUserId, {
    password: finalTempPassword,
    app_metadata: {
      ...existingAppMeta,
      must_change_password: true,
      temp_password_set_at: nowIso,
      temp_password_set_by: actorEmail
    }
  });

  if (updateErr) {
    return {
      ok: false,
      statusCode: 500,
      error: updateErr.message || 'Failed to set temporary password.'
    };
  }

  // Record audit log (strictly WITHOUT storing the password!)
  try {
    await client.from('growth_audit_logs').insert([
      {
        action: 'PARTNER_TEMP_PASSWORD_SET',
        actor_email: actorEmail,
        target_id: authUserId,
        details: {
          partner_email: email,
          must_change_password: true,
          mode: trimmedInput ? 'custom' : 'auto_generated'
        }
      }
    ]);
  } catch {
    // Non-fatal if audit table is unavailable
  }

  return {
    ok: true,
    statusCode: 200,
    temporaryPassword: finalTempPassword,
    email,
    message:
      'Temporary password set. Share it once with the partner — they will be asked to choose a new password upon login.'
  };
}

/**
 * Authenticated Partner/Associate/Manager: Changes their own password in Supabase Auth
 * and clears app_metadata.must_change_password. Never stores plaintext passwords.
 */
export async function changePartnerOwnPassword(
  { authUserId, newPassword = '' },
  client = supabaseAdmin
) {
  if (!authUserId) {
    return { ok: false, statusCode: 401, error: 'Unauthorized.' };
  }

  const cleanPass = String(newPassword || '');
  if (cleanPass.length < 8 || cleanPass.length > 72) {
    return {
      ok: false,
      statusCode: 400,
      error: 'New password must be between 8 and 72 characters.'
    };
  }

  const { data: userData, error: fetchErr } = await client.auth.admin.getUserById(authUserId);
  const targetUser = userData?.user;
  if (fetchErr || !targetUser) {
    return { ok: false, statusCode: 404, error: 'Account not found.' };
  }

  const existingAppMeta = targetUser.app_metadata || {};
  const { error: updateErr } = await client.auth.admin.updateUserById(authUserId, {
    password: cleanPass,
    app_metadata: {
      ...existingAppMeta,
      must_change_password: false,
      password_changed_at: new Date().toISOString()
    }
  });

  if (updateErr) {
    return {
      ok: false,
      statusCode: 500,
      error: updateErr.message || 'Failed to update password.'
    };
  }

  return {
    ok: true,
    statusCode: 200,
    message: 'Password updated successfully.'
  };
}
