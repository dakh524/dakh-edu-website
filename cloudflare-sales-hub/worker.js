/**
 * DAKH Sales Hub — Single Cloudflare Worker Backend
 * Exact Native Column Alignment with Live D1 `dakh-sales-hub` (ID: 3f222ea5-ede5-4d7f-ad66-17165272ec8d)
 *
 * Least-Privilege Auth:
 *   - Validates Supabase Bearer JWT via `${SUPABASE_URL}/auth/v1/user` using `SUPABASE_ANON_KEY`.
 *   - Enforces authoritative server-only `app_metadata.role` + `app_metadata.partner_status` + `banned_until`
 *     + `ADMIN_EMAILS` (and optional `SUPABASE_SERVICE_ROLE_KEY` read-only cross-check on team_members / growth_partners).
 *   - NEVER trusts user-editable `user_metadata` for authorization.
 *   - NEVER logs or exposes secrets.
 */

const DEFAULT_ADMIN_EMAILS = [
  'ceo@dakhedusolutions.in',
  'dakhedusolution@gmail.com',
  'admin@dakhedusolutions.in'
];

const DEFAULT_ALLOWED_ORIGINS = [
  'https://www.dakhedusolutions.in',
  'https://dakhedusolutions.in',
  'http://localhost:5173',
  'http://localhost:3000'
];

const CALLER_ROLES = new Set(['growth_partner', 'growth_associate', 'growth_manager']);

const PENDING_WORKLOAD_STATUSES = new Set(['New', 'Called', 'Interested', 'Follow-Up', 'No Answer']);
const VERIFIED_PERMISSION_VALUES = new Set(['verified', 'granted', 'business_listing']);

const VALID_CALL_STATUSES = new Set([
  'New',
  'Called',
  'Interested',
  'Follow-Up',
  'Converted',
  'Not Interested',
  'No Answer',
  'Opted Out'
]);

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '').slice(-10);
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function getAllowedOrigins(env) {
  const extra = String(env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...extra]);
}

function getAdminEmails(env) {
  const extra = String(env?.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_ADMIN_EMAILS, ...extra]);
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = getAllowedOrigins(env);
  const allowOrigin = allowed.has(origin) ? origin : 'https://www.dakhedusolutions.in';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

function jsonResponse(payload, status, request, env) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...corsHeaders(request, env)
    }
  });
}

function formatLead(row) {
  if (!row) return null;
  const perm = String(row.contact_permission || 'unverified').toLowerCase();
  const isOptedOut = Number(row.do_not_call) === 1 || perm === 'opted_out' || perm === 'denied' || row.status === 'Opted Out';
  return {
    ...row,
    business_type: row.category || '',
    location: row.city || '',
    website: row.website_url || '',
    suggested_approach: row.approach_strategy || '',
    consent_status: row.contact_permission || 'unverified',
    permission_verified: VERIFIED_PERMISSION_VALUES.has(perm) && !isOptedOut
  };
}

function formatCallLog(row) {
  if (!row) return null;
  return {
    ...row,
    notes: row.conversation_notes || '',
    created_at: row.called_at || row.created_at || ''
  };
}

function formatFollowUp(row) {
  if (!row) return null;
  return {
    ...row,
    note: row.notes || ''
  };
}

export async function authenticateSupabaseRequest(request, env, fetchImpl = fetch) {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, code: 'MISSING_TOKEN', error: 'Missing Authorization Bearer token.' };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, code: 'EMPTY_TOKEN', error: 'Empty Bearer token.' };
  }

  const supabaseUrl = String(env?.SUPABASE_URL || '').replace(/\/+$/, '');
  const anonKey = env?.SUPABASE_ANON_KEY || env?.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!supabaseUrl || !anonKey) {
    return {
      ok: false,
      status: 500,
      code: 'SERVER_MISCONFIGURED',
      error: 'Worker missing SUPABASE_URL or SUPABASE_ANON_KEY configuration.'
    };
  }

  // Least-privilege JWT verification via Supabase Auth using anon key
  const userRes = await fetchImpl(`${supabaseUrl}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`
    }
  });

  if (!userRes.ok) {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', error: 'Invalid or expired Supabase session.' };
  }

  const authUser = await userRes.json();
  if (!authUser?.id || !authUser?.email) {
    return { ok: false, status: 401, code: 'INVALID_USER', error: 'Unable to resolve authenticated user.' };
  }

  if (authUser.banned_until && new Date(authUser.banned_until) > new Date()) {
    return { ok: false, status: 403, code: 'ACCOUNT_SUSPENDED', error: 'Your account is suspended.' };
  }

  const email = normalizeEmail(authUser.email);
  const adminEmails = getAdminEmails(env);
  let isAdmin = adminEmails.has(email);

  // Optional live DB cross-check when SUPABASE_SERVICE_ROLE_KEY is configured
  const serviceKey = env?.SUPABASE_SERVICE_ROLE_KEY || '';
  let dbPartnerRow = null;

  if (serviceKey) {
    if (!isAdmin) {
      try {
        const tmRes = await fetchImpl(
          `${supabaseUrl}/rest/v1/team_members?email=ilike.${encodeURIComponent(email)}&select=email,role&limit=1`,
          { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
        );
        if (tmRes.ok) {
          const tmRows = await tmRes.json();
          const role = String(tmRows?.[0]?.role || '').toLowerCase();
          if (['admin', 'ceo', 'superadmin'].includes(role)) isAdmin = true;
        }
      } catch {
        // Non-fatal
      }
    }

    if (!isAdmin) {
      try {
        const gpRes = await fetchImpl(
          `${supabaseUrl}/rest/v1/growth_partners?auth_id=eq.${encodeURIComponent(authUser.id)}&select=id,role,status,full_name,partner_code&limit=1`,
          { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
        );
        if (gpRes.ok) {
          const gpRows = await gpRes.json();
          dbPartnerRow = gpRows?.[0] || null;
        }
      } catch {
        // Non-fatal
      }
    }
  }

  if (isAdmin) {
    return {
      ok: true,
      user: {
        id: authUser.id,
        email,
        fullName: authUser.user_metadata?.full_name || email,
        role: 'admin',
        status: 'Approved',
        isAdmin: true
      }
    };
  }

  const appMeta = authUser.app_metadata || {};
  const role = String(dbPartnerRow?.role || appMeta.role || '').trim().toLowerCase();
  const status = String(dbPartnerRow?.status || appMeta.partner_status || 'Pending').trim();

  if (!CALLER_ROLES.has(role)) {
    return {
      ok: false,
      status: 403,
      code: 'UNAUTHORIZED_ROLE',
      error: 'Your account does not have Sales Hub caller permissions.'
    };
  }

  if (status !== 'Approved') {
    return {
      ok: false,
      status: 403,
      code: status === 'Suspended' ? 'ACCOUNT_SUSPENDED' : 'ACCOUNT_PENDING',
      error:
        status === 'Suspended'
          ? 'Your Sales Hub access has been suspended.'
          : 'Your account is pending admin approval.'
    };
  }

  return {
    ok: true,
    user: {
      id: authUser.id,
      email,
      fullName: dbPartnerRow?.full_name || authUser.user_metadata?.full_name || email,
      partnerCode: dbPartnerRow?.partner_code || appMeta.partner_code || null,
      role,
      status: 'Approved',
      isAdmin: false
    }
  };
}

function callerOwnsLead(lead, user) {
  if (!lead || !user) return false;
  if (user.isAdmin) return true;
  if (lead.assigned_to_auth_id && lead.assigned_to_auth_id === user.id) return true;
  if (lead.assigned_to_email && normalizeEmail(lead.assigned_to_email) === user.email) return true;
  return false;
}

function isLeadOptedOutOrDenied(lead) {
  if (!lead) return true;
  const perm = String(lead.contact_permission || '').toLowerCase();
  return Number(lead.do_not_call) === 1 || lead.status === 'Opted Out' || perm === 'opted_out' || perm === 'denied';
}

/**
 * Pure workload-balanced lead distributor.
 * Prioritizes eligible, approved, sales-enabled callers with the lowest pending workload
 * and optionally enforces a daily assignment limit per caller.
 */
export function planWorkloadBalancedAssignment({ leads = [], callers = [], dailyLimit = null }) {
  const cap = Number(dailyLimit) > 0 ? Math.floor(Number(dailyLimit)) : null;

  let skippedOptedOut = 0;
  const eligibleLeads = [];
  for (const l of leads || []) {
    const isUnassigned = !String(l?.assigned_to_auth_id || '').trim() && !String(l?.assigned_to_email || '').trim();
    if (!isUnassigned) continue;
    if (isLeadOptedOutOrDenied(l)) {
      skippedOptedOut += 1;
      continue;
    }
    eligibleLeads.push(l);
  }
  eligibleLeads.sort((a, b) => Number(a.id || 0) - Number(b.id || 0));

  const pool = (callers || [])
    .filter((c) => {
      if (!c) return false;
      if (c.salesEnabled === false) return false;
      if (c.status && c.status !== 'Approved') return false;
      return Boolean(c.authId || c.id || c.email);
    })
    .map((c) => ({
      authId: String(c.authId || c.id || '').trim() || null,
      email: normalizeEmail(c.email || ''),
      fullName: String(c.fullName || c.full_name || c.email || '').trim(),
      role: String(c.role || 'growth_partner').trim(),
      initialPendingWorkload: Number(c.pendingWorkload || 0),
      pendingWorkload: Number(c.pendingWorkload || 0),
      initialAssignedToday: Number(c.assignedToday || 0),
      assignedToday: Number(c.assignedToday || 0),
      newlyAssigned: 0
    }));

  const assignments = [];
  let skippedDueToLimit = 0;

  if (pool.length === 0) {
    return {
      assignments: [],
      perCallerSummary: [],
      totalEligible: eligibleLeads.length,
      totalPlanned: 0,
      skippedDueToLimit: 0,
      skippedOptedOut
    };
  }

  for (const lead of eligibleLeads) {
    const candidates = cap ? pool.filter((c) => c.assignedToday < cap) : pool;
    if (candidates.length === 0) {
      skippedDueToLimit += 1;
      continue;
    }

    candidates.sort(
      (a, b) =>
        a.pendingWorkload - b.pendingWorkload ||
        a.assignedToday - b.assignedToday ||
        a.email.localeCompare(b.email)
    );

    const chosen = candidates[0];
    assignments.push({
      leadId: lead.id,
      businessName: lead.business_name,
      assigneeAuthId: chosen.authId,
      assigneeEmail: chosen.email,
      assigneeName: chosen.fullName
    });
    chosen.pendingWorkload += 1;
    chosen.assignedToday += 1;
    chosen.newlyAssigned += 1;
  }

  return {
    assignments,
    perCallerSummary: pool.map((c) => ({
      authId: c.authId,
      email: c.email,
      fullName: c.fullName,
      role: c.role,
      initialPendingWorkload: c.initialPendingWorkload,
      projectedPendingWorkload: c.pendingWorkload,
      initialAssignedToday: c.initialAssignedToday,
      projectedAssignedToday: c.assignedToday,
      newlyAssigned: c.newlyAssigned
    })),
    totalEligible: eligibleLeads.length,
    totalPlanned: assignments.length,
    skippedDueToLimit,
    skippedOptedOut
  };
}

async function loadSalesHubSettings(db) {
  const fallback = { autoAssignEnabled: false, dailyAssignmentLimit: null, requireVerifiedPermission: true };
  try {
    const row = await db.prepare('SELECT * FROM sales_hub_settings WHERE id = 1 LIMIT 1').first();
    if (!row) return fallback;
    return {
      autoAssignEnabled: Number(row.auto_assign_enabled) === 1,
      dailyAssignmentLimit: row.daily_assignment_limit !== null && row.daily_assignment_limit !== undefined ? Number(row.daily_assignment_limit) : null,
      requireVerifiedPermission: row.require_verified_permission === undefined ? true : Number(row.require_verified_permission) === 1,
      updatedBy: row.updated_by || null,
      updatedAt: row.updated_at || null
    };
  } catch {
    return fallback;
  }
}

async function loadCallerPreferencesAndWorkloads(db, approvedCallers = []) {
  let callerPrefRows = [];
  let assignedLeadRows = [];
  let todayAssignRows = [];
  const todayStartIso = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';

  try {
    const [prefRes, leadRes, assignRes] = await Promise.all([
      db.prepare('SELECT * FROM sales_callers').all(),
      db
        .prepare(
          `SELECT id, status, do_not_call, assigned_to_auth_id, assigned_to_email, assigned_to_name
           FROM business_leads
           WHERE (assigned_to_auth_id IS NOT NULL AND assigned_to_auth_id <> '')
              OR (assigned_to_email IS NOT NULL AND assigned_to_email <> '')`
        )
        .all(),
      db
        .prepare(`SELECT lead_id, assigned_to, assigned_at FROM lead_assignments WHERE assigned_at >= ?`)
        .bind(todayStartIso)
        .all()
    ]);
    callerPrefRows = prefRes?.results || [];
    assignedLeadRows = leadRes?.results || [];
    todayAssignRows = assignRes?.results || [];
  } catch {
    // Non-fatal fallback if optional tables have not been migrated yet
  }

  const prefByAuth = new Map();
  const prefByEmail = new Map();
  for (const r of callerPrefRows) {
    if (r.auth_id) prefByAuth.set(String(r.auth_id), r);
    if (r.email) prefByEmail.set(normalizeEmail(r.email), r);
  }

  const pendingByKey = new Map();
  const totalByKey = new Map();
  for (const l of assignedLeadRows) {
    const authKey = String(l.assigned_to_auth_id || '').trim();
    const emailKey = normalizeEmail(l.assigned_to_email || '');
    const isPending = Number(l.do_not_call || 0) === 0 && PENDING_WORKLOAD_STATUSES.has(String(l.status || 'New'));
    for (const k of [authKey, emailKey].filter(Boolean)) {
      totalByKey.set(k, (totalByKey.get(k) || 0) + 1);
      if (isPending) pendingByKey.set(k, (pendingByKey.get(k) || 0) + 1);
    }
  }

  const todayByKey = new Map();
  for (const a of todayAssignRows) {
    const k = normalizeEmail(a.assigned_to || '');
    if (k) todayByKey.set(k, (todayByKey.get(k) || 0) + 1);
  }

  const combinedMap = new Map();
  for (const c of approvedCallers || []) {
    const authId = String(c.authId || c.id || '').trim() || null;
    const email = normalizeEmail(c.email || '');
    const key = authId || email;
    if (!key) continue;
    const pref = (authId && prefByAuth.get(authId)) || (email && prefByEmail.get(email)) || null;
    const salesEnabled = pref ? Number(pref.sales_enabled) === 1 : true;
    const pendingWorkload = Math.max(
      authId ? pendingByKey.get(authId) || 0 : 0,
      email ? pendingByKey.get(email) || 0 : 0
    );
    const totalAssigned = Math.max(
      authId ? totalByKey.get(authId) || 0 : 0,
      email ? totalByKey.get(email) || 0 : 0
    );
    const assignedToday = Math.max(
      authId ? todayByKey.get(authId.toLowerCase()) || 0 : 0,
      email ? todayByKey.get(email) || 0 : 0
    );
    combinedMap.set(key, {
      authId,
      email,
      fullName: String(c.fullName || c.full_name || pref?.full_name || email).trim(),
      role: String(c.role || pref?.role || 'growth_partner').trim(),
      status: c.status || 'Approved',
      salesEnabled,
      pendingWorkload,
      totalAssigned,
      assignedToday
    });
  }

  // Also include saved sales_callers if caller list wasn't passed (e.g., GET /admin/auto-assign/settings)
  if ((approvedCallers || []).length === 0) {
    for (const pref of callerPrefRows) {
      const authId = String(pref.auth_id || '').trim() || null;
      const email = normalizeEmail(pref.email || '');
      const key = authId || email;
      if (!key || combinedMap.has(key)) continue;
      combinedMap.set(key, {
        authId,
        email,
        fullName: pref.full_name || email,
        role: pref.role || 'growth_partner',
        status: 'Approved',
        salesEnabled: Number(pref.sales_enabled) === 1,
        pendingWorkload: Math.max(
          authId ? pendingByKey.get(authId) || 0 : 0,
          email ? pendingByKey.get(email) || 0 : 0
        ),
        totalAssigned: Math.max(
          authId ? totalByKey.get(authId) || 0 : 0,
          email ? totalByKey.get(email) || 0 : 0
        ),
        assignedToday: email ? todayByKey.get(email) || 0 : 0
      });
    }
  }

  const callersWithWorkload = Array.from(combinedMap.values());
  return { callersWithWorkload, callerPrefRows };
}

async function acquireAutoAssignLock(db, actorEmail) {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresIso = new Date(now + 30_000).toISOString();
  try {
    await db
      .prepare(`DELETE FROM sales_assignment_locks WHERE lock_key = 'auto_assign' AND expires_at <= ?`)
      .bind(nowIso)
      .run();
    const res = await db
      .prepare(
        `INSERT OR IGNORE INTO sales_assignment_locks (lock_key, locked_by, expires_at) VALUES ('auto_assign', ?, ?)`
      )
      .bind(actorEmail || 'admin', expiresIso)
      .run();
    return Number(res?.meta?.changes || 0) > 0;
  } catch {
    return true;
  }
}

async function releaseAutoAssignLock(db) {
  try {
    await db.prepare(`DELETE FROM sales_assignment_locks WHERE lock_key = 'auto_assign'`).run();
  } catch {
    // Non-fatal
  }
}

async function executeAutoAssignment(db, { approvedCallers = [], leadIds = null, dailyLimitOverride = undefined, actorUser }) {
  const acquired = await acquireAutoAssignLock(db, actorUser?.email);
  if (!acquired) {
    return {
      ok: false,
      status: 409,
      code: 'CONCURRENT_ASSIGNMENT',
      error: 'Another automatic assignment run is currently in progress. Please try again in a few seconds.'
    };
  }

  try {
    const [settings, { callersWithWorkload }, { results: unassignedRaw = [] }] = await Promise.all([
      loadSalesHubSettings(db),
      loadCallerPreferencesAndWorkloads(db, approvedCallers),
      db
        .prepare(
          `SELECT * FROM business_leads
           WHERE (assigned_to_auth_id IS NULL OR assigned_to_auth_id = '')
             AND (assigned_to_email IS NULL OR assigned_to_email = '')
           ORDER BY id ASC
           LIMIT 500`
        )
        .all()
    ]);

    const leadIdFilter = Array.isArray(leadIds) && leadIds.length > 0 ? new Set(leadIds.map(Number)) : null;
    const candidateLeads = leadIdFilter
      ? unassignedRaw.filter((l) => leadIdFilter.has(Number(l.id)))
      : unassignedRaw;

    const effectiveDailyLimit =
      dailyLimitOverride !== undefined ? dailyLimitOverride : settings.dailyAssignmentLimit;

    const plan = planWorkloadBalancedAssignment({
      leads: candidateLeads,
      callers: callersWithWorkload,
      dailyLimit: effectiveDailyLimit
    });

    const nowIso = new Date().toISOString();
    let actuallyAssigned = 0;
    let skippedConflicts = 0;

    for (const item of plan.assignments) {
      const updRes = await db
        .prepare(
          `UPDATE business_leads
           SET assigned_to_auth_id = ?, assigned_to_email = ?, assigned_to_name = ?, updated_at = ?
           WHERE id = ?
             AND (assigned_to_auth_id IS NULL OR assigned_to_auth_id = '')
             AND (assigned_to_email IS NULL OR assigned_to_email = '')
             AND COALESCE(do_not_call, 0) = 0
             AND lower(COALESCE(contact_permission, '')) NOT IN ('opted_out', 'denied')`
        )
        .bind(item.assigneeAuthId || null, item.assigneeEmail || null, item.assigneeName || null, nowIso, item.leadId)
        .run();

      if (Number(updRes?.meta?.changes || 0) > 0) {
        await db
          .prepare(
            `INSERT INTO lead_assignments (lead_id, assigned_to, assigned_by, status, assigned_at)
             VALUES (?, ?, ?, 'active', ?)`
          )
          .bind(item.leadId, item.assigneeEmail || item.assigneeAuthId, `auto:${actorUser?.email || 'system'}`, nowIso)
          .run();
        actuallyAssigned += 1;
      } else {
        skippedConflicts += 1;
      }
    }

    await writeAuditLog(db, {
      actorAuthId: actorUser?.id || null,
      actorEmail: actorUser?.email || 'system',
      action: 'LEADS_AUTO_ASSIGNED',
      targetType: 'lead_assignment',
      details: {
        assignedCount: actuallyAssigned,
        skippedConflicts,
        skippedDueToLimit: plan.skippedDueToLimit,
        skippedOptedOut: plan.skippedOptedOut,
        dailyLimit: effectiveDailyLimit
      }
    });

    return {
      ok: true,
      status: 200,
      assignedCount: actuallyAssigned,
      skippedConflicts,
      skippedDueToLimit: plan.skippedDueToLimit,
      skippedOptedOut: plan.skippedOptedOut,
      perCallerSummary: plan.perCallerSummary
    };
  } finally {
    await releaseAutoAssignLock(db);
  }
}

async function getContactRestriction(db, lead, { requireVerified = true } = {}) {
  if (!lead) return { blocked: false };
  const perm = String(lead.contact_permission || '').toLowerCase();
  if (Number(lead.do_not_call) === 1 || perm === 'opted_out') {
    return { blocked: true, code: 'CONTACT_OPTED_OUT', reason: 'Lead has opted out / do-not-call active.' };
  }
  if (perm === 'denied') {
    return { blocked: true, code: 'CONTACT_PERMISSION_DENIED', reason: 'Contact permission denied for this lead.' };
  }

  const phone = normalizePhone(lead.phone || lead.phone_normalized);
  const email = normalizeEmail(lead.email);
  const leadId = lead.id || null;

  const pref = await db
    .prepare(
      `SELECT id, permission_status, reason FROM contact_preferences
       WHERE (lead_id IS NOT NULL AND lead_id = ?)
          OR (phone_normalized IS NOT NULL AND phone_normalized = ?)
          OR (email_normalized IS NOT NULL AND email_normalized = ?)
       ORDER BY id DESC
       LIMIT 1`
    )
    .bind(leadId ?? -1, phone || '__none__', email || '__none__')
    .first();

  if (pref && ['opted_out', 'denied', 'do_not_call'].includes(String(pref.permission_status || '').toLowerCase())) {
    return {
      blocked: true,
      code: 'CONTACT_OPTED_OUT',
      reason: pref.reason || 'Contact is restricted in contact_preferences.'
    };
  }

  if (requireVerified && !VERIFIED_PERMISSION_VALUES.has(perm)) {
    return {
      blocked: true,
      code: 'CONTACT_PERMISSION_UNVERIFIED',
      reason: 'Calling is blocked until contact permission is verified for this lead.'
    };
  }

  return { blocked: false };
}

async function writeAuditLog(db, { actorAuthId, actorEmail, action, targetType, targetId, details }) {
  try {
    await db
      .prepare(
        `INSERT INTO sales_audit_logs (actor_auth_id, actor_email, action, target_type, target_id, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        actorAuthId || null,
        actorEmail || 'system',
        action,
        targetType,
        targetId ? String(targetId) : null,
        JSON.stringify(details || {}),
        new Date().toISOString()
      )
      .run();
  } catch {
    // Non-fatal
  }
}

export async function handleSalesHubRequest(request, env, fetchImpl = fetch) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const db = env?.DB;

  // 1. Public Health Check
  if ((path === '/' || path === '/health') && request.method === 'GET') {
    try {
      await db.prepare('SELECT 1 AS ok').first();
      return jsonResponse({ service: 'DAKH Sales Hub', status: 'online', database: 'connected' }, 200, request, env);
    } catch (err) {
      return jsonResponse({ service: 'DAKH Sales Hub', status: 'degraded', error: err.message }, 500, request, env);
    }
  }

  // 2. Authenticate all protected endpoints via Supabase Auth
  const auth = await authenticateSupabaseRequest(request, env, fetchImpl);
  if (!auth.ok) {
    return jsonResponse({ success: false, code: auth.code, error: auth.error }, auth.status, request, env);
  }
  const user = auth.user;

  // 3. GET /me
  if (path === '/me' && request.method === 'GET') {
    return jsonResponse({ success: true, user }, 200, request, env);
  }

  // =========================================================================
  // CALLER ROUTES (Strictly scoped to assigned business_leads)
  // =========================================================================

  if (path === '/leads' && request.method === 'GET') {
    const statusFilter = (url.searchParams.get('status') || '').trim();
    const [{ results: allAssignedRaw = [] }, { results: followUps = [] }, { results: callerCallLogs = [] }] =
      await Promise.all([
        db
          .prepare(
            `SELECT * FROM business_leads
             WHERE (assigned_to_auth_id = ? OR lower(assigned_to_email) = ?)
             ORDER BY id DESC
             LIMIT 250`
          )
          .bind(user.id, user.email)
          .all(),
        db
          .prepare(
            `SELECT * FROM follow_ups
             WHERE (caller_id = ? OR lower(caller_email) = ?) AND lower(status) = 'pending'
             ORDER BY scheduled_at ASC
             LIMIT 50`
          )
          .bind(user.id, user.email)
          .all(),
        db
          .prepare(
            `SELECT * FROM call_logs
             WHERE (caller_id = ? OR lower(caller_email) = ?)
             ORDER BY id DESC
             LIMIT 50`
          )
          .bind(user.id, user.email)
          .all()
      ]);

    const allAssigned = allAssignedRaw.map(formatLead);
    const leadLookup = new Map(allAssigned.map((l) => [Number(l.id), l]));

    const filteredLeads =
      statusFilter && VALID_CALL_STATUSES.has(statusFilter)
        ? allAssigned.filter((l) => String(l.status || 'New').toLowerCase() === statusFilter.toLowerCase())
        : allAssigned;

    const statusBreakdown = {};
    let interestedClients = 0;
    let convertedClients = 0;
    let contactedLeads = 0;
    let optedOutCount = 0;

    for (const l of allAssigned) {
      const st = l.status || 'New';
      statusBreakdown[st] = (statusBreakdown[st] || 0) + 1;
      if (st === 'Interested' || st === 'Converted') interestedClients += 1;
      if (st === 'Converted') convertedClients += 1;
      if (st !== 'New') contactedLeads += 1;
      if (Number(l.do_not_call) === 1 || st === 'Opted Out') optedOutCount += 1;
    }

    const enrichedFollowUps = followUps.map((f) => {
      const formatted = formatFollowUp(f);
      const lead = leadLookup.get(Number(f.lead_id));
      return {
        ...formatted,
        business_name: lead?.business_name || '',
        location: lead?.location || ''
      };
    });

    const enrichedCallLogs = callerCallLogs.map((c) => {
      const formatted = formatCallLog(c);
      const lead = leadLookup.get(Number(c.lead_id));
      return {
        ...formatted,
        business_name: lead?.business_name || '',
        location: lead?.location || ''
      };
    });

    return jsonResponse(
      {
        success: true,
        leads: filteredLeads,
        followUps: enrichedFollowUps,
        callLogs: enrichedCallLogs,
        analytics: {
          assignedLeads: allAssigned.length,
          callsCompleted: callerCallLogs.length,
          interestedClients,
          convertedClients,
          contactedLeads,
          pendingFollowUps: followUps.length,
          optedOutCount,
          statusBreakdown
        }
      },
      200,
      request,
      env
    );
  }

  const leadMatch = path.match(/^\/leads\/([^/]+)(?:\/(call-log|followup|opt-out))?$/);
  if (leadMatch) {
    const leadId = Number(decodeURIComponent(leadMatch[1]));
    const subAction = leadMatch[2] || null;
    if (!Number.isFinite(leadId)) {
      return jsonResponse({ success: false, error: 'Invalid lead ID.' }, 400, request, env);
    }

    const lead = await db.prepare('SELECT * FROM business_leads WHERE id = ? LIMIT 1').bind(leadId).first();
    if (!lead) {
      return jsonResponse({ success: false, error: 'Business lead not found.' }, 404, request, env);
    }

    if (!callerOwnsLead(lead, user)) {
      return jsonResponse(
        { success: false, code: 'FORBIDDEN_LEAD_ACCESS', error: 'You can only access business leads assigned to you.' },
        403,
        request,
        env
      );
    }

    // GET /leads/:id
    if (!subAction && request.method === 'GET') {
      const [{ results: callLogs = [] }, { results: followUps = [] }, restriction] = await Promise.all([
        db.prepare('SELECT * FROM call_logs WHERE lead_id = ? ORDER BY id DESC LIMIT 50').bind(leadId).all(),
        db.prepare('SELECT * FROM follow_ups WHERE lead_id = ? ORDER BY scheduled_at ASC LIMIT 20').bind(leadId).all(),
        getContactRestriction(db, lead, { requireVerified: true })
      ]);
      const perm = String(lead.contact_permission || '').toLowerCase();
      const isOptedOut =
        Number(lead.do_not_call) === 1 ||
        perm === 'opted_out' ||
        perm === 'denied' ||
        restriction.code === 'CONTACT_OPTED_OUT' ||
        restriction.code === 'CONTACT_PERMISSION_DENIED';
      const permissionVerified = VERIFIED_PERMISSION_VALUES.has(perm) && !restriction.blocked;
      return jsonResponse(
        {
          success: true,
          lead: {
            ...formatLead(lead),
            optedOut: isOptedOut,
            permissionVerified,
            contactBlockReason: restriction.blocked ? restriction.reason : null
          },
          callLogs: callLogs.map(formatCallLog),
          followUps: followUps.map(formatFollowUp)
        },
        200,
        request,
        env
      );
    }

    // POST /leads/:id/opt-out
    if (subAction === 'opt-out' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const reason = String(body.reason || 'Requested opt-out / do not contact').trim().slice(0, 300);
      const nowIso = new Date().toISOString();

      await db
        .prepare(
          `UPDATE business_leads
           SET do_not_call = 1, contact_permission = 'opted_out', status = 'Opted Out', updated_at = ?
           WHERE id = ?`
        )
        .bind(nowIso, leadId)
        .run();

      await db
        .prepare(
          `INSERT INTO contact_preferences (
             lead_id, permission_status, permission_source, updated_by, updated_at,
             phone_normalized, email_normalized, reason
           ) VALUES (?, 'opted_out', 'caller_opt_out', ?, ?, ?, ?, ?)`
        )
        .bind(
          leadId,
          user.email,
          nowIso,
          normalizePhone(lead.phone || lead.phone_normalized) || null,
          normalizeEmail(lead.email) || null,
          reason
        )
        .run();

      await db
        .prepare(`UPDATE follow_ups SET status = 'cancelled', updated_at = ? WHERE lead_id = ? AND lower(status) = 'pending'`)
        .bind(nowIso, leadId)
        .run();

      await writeAuditLog(db, {
        actorAuthId: user.id,
        actorEmail: user.email,
        action: 'LEAD_OPTED_OUT',
        targetType: 'business_lead',
        targetId: leadId,
        details: { reason }
      });

      return jsonResponse({ success: true, message: 'Lead marked Opted Out and recorded in contact_preferences.' }, 200, request, env);
    }

    // Enforce opt-out & contact permission verification before logging calls or scheduling follow-ups
    if ((subAction === 'call-log' || subAction === 'followup') && request.method === 'POST') {
      const restriction = await getContactRestriction(db, lead, { requireVerified: true });
      if (restriction.blocked) {
        return jsonResponse(
          { success: false, code: restriction.code, error: `Contact blocked: ${restriction.reason}` },
          403,
          request,
          env
        );
      }
    }

    // POST /leads/:id/call-log
    if (subAction === 'call-log' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const callStatus = String(body.callStatus || 'Called').trim();
      const notes = String(body.notes || '').trim().slice(0, 2000);
      const customerRequirements = String(body.customerRequirements || '').trim().slice(0, 1500);
      const estimatedBudget = body.estimatedBudget !== undefined && body.estimatedBudget !== '' ? Number(body.estimatedBudget) : null;
      const nextFollowupAt = body.nextFollowupAt ? String(body.nextFollowupAt).trim() : null;

      if (!VALID_CALL_STATUSES.has(callStatus)) {
        return jsonResponse({ success: false, error: `Invalid callStatus "${callStatus}".` }, 400, request, env);
      }
      if (callStatus === 'Opted Out') {
        return jsonResponse({ success: false, error: 'Use POST /leads/:id/opt-out to record opt-outs.' }, 400, request, env);
      }

      const nowIso = new Date().toISOString();

      const logRes = await db
        .prepare(
          `INSERT INTO call_logs (
             lead_id, caller_id, caller_email, caller_name,
             call_status, conversation_notes, customer_requirements, estimated_budget, follow_up_date, called_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          leadId,
          user.id,
          user.email,
          user.fullName || user.email,
          callStatus,
          notes || null,
          customerRequirements || null,
          Number.isFinite(estimatedBudget) ? estimatedBudget : null,
          nextFollowupAt,
          nowIso
        )
        .run();

      await db
        .prepare(
          `UPDATE business_leads
           SET status = ?, customer_requirements = COALESCE(?, customer_requirements), last_called_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .bind(callStatus, customerRequirements || null, nowIso, nowIso, leadId)
        .run();

      let followupId = null;
      if (nextFollowupAt) {
        const fuRes = await db
          .prepare(
            `INSERT INTO follow_ups (lead_id, caller_id, caller_email, scheduled_at, notes, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`
          )
          .bind(leadId, user.id, user.email, nextFollowupAt, notes || customerRequirements || null, nowIso, nowIso)
          .run();
        followupId = fuRes?.meta?.last_row_id || null;
      }

      await writeAuditLog(db, {
        actorAuthId: user.id,
        actorEmail: user.email,
        action: 'CALL_LOGGED',
        targetType: 'business_lead',
        targetId: leadId,
        details: { callStatus, followupId }
      });

      return jsonResponse(
        { success: true, callLogId: logRes?.meta?.last_row_id || null, followupId, status: callStatus },
        200,
        request,
        env
      );
    }

    // POST /leads/:id/followup
    if (subAction === 'followup' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const nowIso = new Date().toISOString();

      if (body.followupId && (body.status === 'Completed' || body.status === 'Cancelled')) {
        const lowerStatus = body.status.toLowerCase();
        await db
          .prepare(
            `UPDATE follow_ups SET status = ?, completed_at = ?, updated_at = ? WHERE id = ? AND lead_id = ?`
          )
          .bind(lowerStatus, lowerStatus === 'completed' ? nowIso : null, nowIso, Number(body.followupId), leadId)
          .run();
        return jsonResponse({ success: true, followupId: body.followupId, status: lowerStatus }, 200, request, env);
      }

      const scheduledAt = String(body.scheduledAt || '').trim();
      const note = String(body.note || '').trim().slice(0, 1000);
      if (!scheduledAt) {
        return jsonResponse({ success: false, error: 'scheduledAt timestamp is required.' }, 400, request, env);
      }

      const fuRes = await db
        .prepare(
          `INSERT INTO follow_ups (lead_id, caller_id, caller_email, scheduled_at, notes, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`
        )
        .bind(leadId, user.id, user.email, scheduledAt, note || null, nowIso, nowIso)
        .run();

      await db
        .prepare(`UPDATE business_leads SET status = 'Follow-Up', updated_at = ? WHERE id = ?`)
        .bind(nowIso, leadId)
        .run();

      return jsonResponse(
        { success: true, followupId: fuRes?.meta?.last_row_id || null, status: 'pending' },
        200,
        request,
        env
      );
    }
  }

  // =========================================================================
  // ADMIN-ONLY ROUTES
  // =========================================================================
  if (path.startsWith('/admin/')) {
    if (!user.isAdmin) {
      return jsonResponse(
        { success: false, code: 'ADMIN_REQUIRED', error: 'Forbidden: Only authorized admins can perform this action.' },
        403,
        request,
        env
      );
    }

    // GET /admin/leads
    if (path === '/admin/leads' && request.method === 'GET') {
      const { results = [] } = await db
        .prepare('SELECT * FROM business_leads ORDER BY id DESC LIMIT 500')
        .all();
      return jsonResponse({ success: true, leads: results.map(formatLead) }, 200, request, env);
    }

    // POST /admin/leads/import
    if (path === '/admin/leads/import' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const items = Array.isArray(body.leads) ? body.leads : [];
      const fileName = String(body.fileName || 'manual_import.csv').trim().slice(0, 200);

      if (items.length === 0) {
        return jsonResponse({ success: false, error: 'Provide a non-empty leads array.' }, 400, request, env);
      }
      if (items.length > 500) {
        return jsonResponse({ success: false, error: 'Batch limit is 500 leads per import.' }, 400, request, env);
      }

      const nowIso = new Date().toISOString();
      const batchRes = await db
        .prepare(
          `INSERT INTO lead_imports (file_name, imported_by, total_rows, successful_rows, skipped_rows, failed_rows, imported_at)
           VALUES (?, ?, ?, 0, 0, 0, ?)`
        )
        .bind(fileName, user.email, items.length, nowIso)
        .run();
      const batchId = batchRes?.meta?.last_row_id || null;

      let importedCount = 0;
      let duplicateCount = 0;
      let suppressedCount = 0;
      let failedCount = 0;
      const importedLeadIds = [];
      const seenPhonesInBatch = new Set();

      for (const raw of items) {
        const businessName = String(raw.businessName || raw.business_name || raw.name || '').trim();
        const category = String(raw.businessType || raw.category || raw.business_type || '').trim() || null;
        const address = String(raw.address || '').trim() || null;
        const city = String(raw.location || raw.city || '').trim() || null;
        const phone = String(raw.phone || raw.phone_number || '').trim();
        const phoneNorm = normalizePhone(phone);
        const email = normalizeEmail(raw.email || '');
        const websiteUrl = String(raw.website || raw.website_url || '').trim() || null;
        const approachStrategy = String(raw.suggestedApproach || raw.approach_strategy || raw.suggested_approach || '').trim() || null;

        if (!businessName || (!phoneNorm && !email)) {
          failedCount += 1;
          continue;
        }

        if (phoneNorm) {
          if (seenPhonesInBatch.has(phoneNorm)) {
            duplicateCount += 1;
            continue;
          }
          seenPhonesInBatch.add(phoneNorm);

          const existing = await db
            .prepare('SELECT id FROM business_leads WHERE phone_normalized = ? LIMIT 1')
            .bind(phoneNorm)
            .first();
          if (existing) {
            duplicateCount += 1;
            continue;
          }
        }

        const restriction = await getContactRestriction(
          db,
          {
            phone,
            phone_normalized: phoneNorm,
            email,
            do_not_call: 0,
            contact_permission: 'granted'
          },
          { requireVerified: false }
        );

        const defaultPerm = body.markPermissionVerified ? 'verified' : 'unverified';
        const contactPerm = restriction.blocked
          ? 'opted_out'
          : String(raw.consentStatus || defaultPerm).trim().toLowerCase();
        const doNotCall = restriction.blocked ? 1 : 0;
        const status = restriction.blocked ? 'Opted Out' : 'New';

        const insRes = await db
          .prepare(
            `INSERT INTO business_leads (
               business_name, category, city, address, phone, phone_normalized,
               email, website_url, approach_strategy, source, import_batch_id,
               contact_permission, do_not_call, status,
               assigned_to_auth_id, assigned_to_email, assigned_to_name,
               created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            businessName,
            category,
            city,
            address,
            phone || null,
            phoneNorm || null,
            email || null,
            websiteUrl,
            approachStrategy,
            String(raw.source || 'file_import').trim(),
            batchId,
            contactPerm,
            doNotCall,
            status,
            raw.assignedToAuthId || null,
            raw.assignedToEmail ? normalizeEmail(raw.assignedToEmail) : null,
            raw.assignedToName ? String(raw.assignedToName).trim() : null,
            nowIso,
            nowIso
          )
          .run();

        importedCount += 1;
        if (restriction.blocked) {
          suppressedCount += 1;
        } else if (!raw.assignedToAuthId && !raw.assignedToEmail && insRes?.meta?.last_row_id) {
          importedLeadIds.push(Number(insRes.meta.last_row_id));
        }
      }

      if (batchId) {
        await db
          .prepare(
            `UPDATE lead_imports SET successful_rows = ?, skipped_rows = ?, failed_rows = ? WHERE id = ?`
          )
          .bind(importedCount, duplicateCount, failedCount, batchId)
          .run();
      }

      await writeAuditLog(db, {
        actorAuthId: user.id,
        actorEmail: user.email,
        action: 'LEADS_IMPORTED',
        targetType: 'lead_import',
        targetId: batchId,
        details: { fileName, importedCount, duplicateCount, suppressedCount, failedCount }
      });

      let autoAssignResult = null;
      const settings = await loadSalesHubSettings(db);
      if (settings.autoAssignEnabled && Array.isArray(body.callers) && body.callers.length > 0 && importedLeadIds.length > 0) {
        autoAssignResult = await executeAutoAssignment(db, {
          approvedCallers: body.callers,
          leadIds: importedLeadIds,
          actorUser: user
        });
      }

      return jsonResponse(
        { success: true, batchId, importedCount, duplicateCount, suppressedCount, failedCount, autoAssignResult },
        200,
        request,
        env
      );
    }

    // POST /admin/leads/assign (Manual assignment & reassignment — preserves call_logs & follow_ups)
    if (path === '/admin/leads/assign' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const leadIds = Array.isArray(body.leadIds) ? body.leadIds.map((x) => Number(x)).filter(Number.isFinite) : [];
      const assigneeAuthId = String(body.assigneeAuthId || '').trim();
      const assigneeEmail = normalizeEmail(body.assigneeEmail || '');
      const assigneeName = String(body.assigneeName || assigneeEmail).trim();

      if (leadIds.length === 0 || (!assigneeAuthId && !assigneeEmail)) {
        return jsonResponse({ success: false, error: 'leadIds and assigneeAuthId/assigneeEmail are required.' }, 400, request, env);
      }

      const nowIso = new Date().toISOString();
      let assignedCount = 0;
      let reassignedCount = 0;
      let skippedOptedOut = 0;

      for (const lid of leadIds) {
        const existingLead = await db.prepare('SELECT * FROM business_leads WHERE id = ? LIMIT 1').bind(lid).first();
        if (!existingLead) continue;
        if (isLeadOptedOutOrDenied(existingLead)) {
          skippedOptedOut += 1;
          continue;
        }

        const wasAssigned = Boolean(
          String(existingLead.assigned_to_auth_id || '').trim() || String(existingLead.assigned_to_email || '').trim()
        );
        if (wasAssigned) {
          await db
            .prepare(`UPDATE lead_assignments SET status = 'reassigned' WHERE lead_id = ? AND status = 'active'`)
            .bind(lid)
            .run();
          reassignedCount += 1;
        }

        await db
          .prepare(
            `UPDATE business_leads
             SET assigned_to_auth_id = ?, assigned_to_email = ?, assigned_to_name = ?, updated_at = ?
             WHERE id = ?`
          )
          .bind(assigneeAuthId || null, assigneeEmail || null, assigneeName || null, nowIso, lid)
          .run();

        await db
          .prepare(
            `INSERT INTO lead_assignments (lead_id, assigned_to, assigned_by, status, assigned_at)
             VALUES (?, ?, ?, 'active', ?)`
          )
          .bind(lid, assigneeEmail || assigneeAuthId, user.email, nowIso)
          .run();

        assignedCount += 1;
      }

      await writeAuditLog(db, {
        actorAuthId: user.id,
        actorEmail: user.email,
        action: reassignedCount > 0 ? 'LEADS_REASSIGNED' : 'LEADS_ASSIGNED',
        targetType: 'lead_assignment',
        details: { assignedCount, reassignedCount, skippedOptedOut, assigneeAuthId, assigneeEmail, assigneeName }
      });

      return jsonResponse({ success: true, assignedCount, reassignedCount, skippedOptedOut }, 200, request, env);
    }

    // POST /admin/leads/verify-permission
    if (path === '/admin/leads/verify-permission' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const leadIds = Array.isArray(body.leadIds) ? body.leadIds.map((x) => Number(x)).filter(Number.isFinite) : [];
      const permStatus = String(body.permissionStatus || 'verified').trim().toLowerCase();
      if (leadIds.length === 0 || !['verified', 'unverified'].includes(permStatus)) {
        return jsonResponse({ success: false, error: 'Provide leadIds and permissionStatus (verified | unverified).' }, 400, request, env);
      }

      const nowIso = new Date().toISOString();
      let updatedCount = 0;
      let skippedOptedOut = 0;

      for (const lid of leadIds) {
        const existingLead = await db.prepare('SELECT * FROM business_leads WHERE id = ? LIMIT 1').bind(lid).first();
        if (!existingLead) continue;
        if (Number(existingLead.do_not_call) === 1 || String(existingLead.contact_permission || '').toLowerCase() === 'opted_out') {
          skippedOptedOut += 1;
          continue;
        }

        await db
          .prepare(`UPDATE business_leads SET contact_permission = ?, updated_at = ? WHERE id = ?`)
          .bind(permStatus, nowIso, lid)
          .run();

        await db
          .prepare(
            `INSERT INTO contact_preferences (
               lead_id, permission_status, permission_source, updated_by, updated_at,
               phone_normalized, email_normalized, reason
             ) VALUES (?, ?, 'admin_verification', ?, ?, ?, ?, ?)`
          )
          .bind(
            lid,
            permStatus,
            user.email,
            nowIso,
            normalizePhone(existingLead.phone || existingLead.phone_normalized) || null,
            normalizeEmail(existingLead.email) || null,
            `Admin marked contact permission as ${permStatus}`
          )
          .run();
        updatedCount += 1;
      }

      await writeAuditLog(db, {
        actorAuthId: user.id,
        actorEmail: user.email,
        action: 'CONTACT_PERMISSION_UPDATED',
        targetType: 'business_lead',
        details: { updatedCount, skippedOptedOut, permissionStatus: permStatus }
      });

      return jsonResponse({ success: true, updatedCount, skippedOptedOut, permissionStatus: permStatus }, 200, request, env);
    }

    // GET /admin/auto-assign/settings
    if (path === '/admin/auto-assign/settings' && request.method === 'GET') {
      const [settings, { callersWithWorkload, callerPrefRows }] = await Promise.all([
        loadSalesHubSettings(db),
        loadCallerPreferencesAndWorkloads(db, [])
      ]);
      return jsonResponse(
        {
          success: true,
          settings,
          callerPreferences: callerPrefRows,
          workloads: callersWithWorkload
        },
        200,
        request,
        env
      );
    }

    // POST /admin/auto-assign/settings
    if (path === '/admin/auto-assign/settings' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const current = await loadSalesHubSettings(db);
      const nowIso = new Date().toISOString();

      const nextAutoAssign =
        body.autoAssignEnabled !== undefined ? Boolean(body.autoAssignEnabled) : current.autoAssignEnabled;
      const nextDailyLimit =
        body.dailyAssignmentLimit !== undefined
          ? Number(body.dailyAssignmentLimit) > 0
            ? Math.floor(Number(body.dailyAssignmentLimit))
            : null
          : current.dailyAssignmentLimit;
      const nextRequireVerified =
        body.requireVerifiedPermission !== undefined
          ? Boolean(body.requireVerifiedPermission)
          : current.requireVerifiedPermission;

      await db
        .prepare(
          `INSERT INTO sales_hub_settings (id, auto_assign_enabled, daily_assignment_limit, require_verified_permission, updated_by, updated_at)
           VALUES (1, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             auto_assign_enabled = excluded.auto_assign_enabled,
             daily_assignment_limit = excluded.daily_assignment_limit,
             require_verified_permission = excluded.require_verified_permission,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`
        )
        .bind(nextAutoAssign ? 1 : 0, nextDailyLimit, nextRequireVerified ? 1 : 0, user.email, nowIso)
        .run();

      if (body.callerToggle && (body.callerToggle.authId || body.callerToggle.email)) {
        const ct = body.callerToggle;
        const cAuthId = String(ct.authId || ct.email).trim();
        const cEmail = normalizeEmail(ct.email || '');
        const cName = String(ct.fullName || cEmail).trim();
        const cRole = String(ct.role || 'growth_partner').trim();
        const cEnabled = ct.salesEnabled !== false ? 1 : 0;

        await db
          .prepare(
            `INSERT INTO sales_callers (auth_id, email, full_name, role, sales_enabled, updated_by, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(auth_id) DO UPDATE SET
               email = excluded.email,
               full_name = excluded.full_name,
               role = excluded.role,
               sales_enabled = excluded.sales_enabled,
               updated_by = excluded.updated_by,
               updated_at = excluded.updated_at`
          )
          .bind(cAuthId, cEmail, cName, cRole, cEnabled, user.email, nowIso)
          .run();
      }

      await writeAuditLog(db, {
        actorAuthId: user.id,
        actorEmail: user.email,
        action: 'AUTO_ASSIGN_SETTINGS_UPDATED',
        targetType: 'sales_hub_settings',
        details: {
          autoAssignEnabled: nextAutoAssign,
          dailyAssignmentLimit: nextDailyLimit,
          callerToggle: body.callerToggle || null
        }
      });

      const updated = await loadSalesHubSettings(db);
      return jsonResponse({ success: true, settings: updated }, 200, request, env);
    }

    // POST /admin/auto-assign/preview
    if (path === '/admin/auto-assign/preview' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const callers = Array.isArray(body.callers) ? body.callers : [];
      const leadIds = Array.isArray(body.leadIds) ? body.leadIds.map(Number).filter(Number.isFinite) : null;

      const [settings, { callersWithWorkload }, { results: unassignedRaw = [] }] = await Promise.all([
        loadSalesHubSettings(db),
        loadCallerPreferencesAndWorkloads(db, callers),
        db
          .prepare(
            `SELECT * FROM business_leads
             WHERE (assigned_to_auth_id IS NULL OR assigned_to_auth_id = '')
               AND (assigned_to_email IS NULL OR assigned_to_email = '')
             ORDER BY id ASC
             LIMIT 500`
          )
          .all()
      ]);

      const leadIdSet = leadIds && leadIds.length > 0 ? new Set(leadIds) : null;
      const targetLeads = leadIdSet ? unassignedRaw.filter((l) => leadIdSet.has(Number(l.id))) : unassignedRaw;
      const effectiveLimit =
        body.dailyLimitOverride !== undefined ? body.dailyLimitOverride : settings.dailyAssignmentLimit;

      const preview = planWorkloadBalancedAssignment({
        leads: targetLeads,
        callers: callersWithWorkload,
        dailyLimit: effectiveLimit
      });

      return jsonResponse({ success: true, settings, preview }, 200, request, env);
    }

    // POST /admin/auto-assign/run
    if (path === '/admin/auto-assign/run' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const callers = Array.isArray(body.callers) ? body.callers : [];
      const leadIds = Array.isArray(body.leadIds) ? body.leadIds.map(Number).filter(Number.isFinite) : null;

      if (callers.length === 0) {
        return jsonResponse(
          { success: false, error: 'Provide approved active callers to run automatic assignment.' },
          400,
          request,
          env
        );
      }

      const result = await executeAutoAssignment(db, {
        approvedCallers: callers,
        leadIds,
        dailyLimitOverride: body.dailyLimitOverride,
        actorUser: user
      });

      return jsonResponse(
        {
          success: result.ok,
          ...result
        },
        result.status || 200,
        request,
        env
      );
    }

    // GET /admin/reports
    if (path === '/admin/reports' && request.method === 'GET') {
      const [
        { results: allLeads = [] },
        { results: recentCalls = [] },
        { results: pendingFollowUps = [] },
        { results: recentImports = [] }
      ] = await Promise.all([
        db.prepare('SELECT id, business_name, status, do_not_call, assigned_to_auth_id, assigned_to_email, assigned_to_name FROM business_leads LIMIT 1000').all(),
        db.prepare('SELECT * FROM call_logs ORDER BY id DESC LIMIT 100').all(),
        db.prepare(`SELECT * FROM follow_ups WHERE lower(status) = 'pending' ORDER BY scheduled_at ASC LIMIT 100`).all(),
        db.prepare('SELECT * FROM lead_imports ORDER BY id DESC LIMIT 30').all()
      ]);

      const perfMap = new Map();
      const ensurePerf = (email, name) => {
        const key = normalizeEmail(email || 'unassigned');
        if (!perfMap.has(key)) {
          perfMap.set(key, {
            callerEmail: key,
            callerName: name || key,
            assignedLeads: 0,
            callsLogged: 0,
            interested: 0,
            converted: 0,
            followUpsPending: 0,
            optedOut: 0
          });
        }
        return perfMap.get(key);
      };

      for (const l of allLeads) {
        if (!l.assigned_to_email) continue;
        const p = ensurePerf(l.assigned_to_email, l.assigned_to_name);
        p.assignedLeads += 1;
        if (l.status === 'Interested') p.interested += 1;
        if (l.status === 'Converted') p.converted += 1;
        if (l.status === 'Opted Out' || Number(l.do_not_call) === 1) p.optedOut += 1;
      }

      for (const c of recentCalls) {
        const p = ensurePerf(c.caller_email || c.caller_id, c.caller_name);
        p.callsLogged += 1;
      }

      for (const f of pendingFollowUps) {
        const p = ensurePerf(f.caller_email || f.caller_id, f.caller_email || f.caller_id);
        p.followUpsPending += 1;
      }

      const callerPerformance = Array.from(perfMap.values()).sort(
        (a, b) => b.converted - a.converted || b.callsLogged - a.callsLogged
      );

      return jsonResponse(
        {
          success: true,
          summary: {
            totalLeads: allLeads.length,
            unassignedLeads: allLeads.filter((l) => !l.assigned_to_email && !l.assigned_to_auth_id).length,
            interestedLeads: allLeads.filter((l) => l.status === 'Interested').length,
            convertedLeads: allLeads.filter((l) => l.status === 'Converted').length,
            optedOutLeads: allLeads.filter((l) => l.status === 'Opted Out' || Number(l.do_not_call) === 1).length,
            totalCallsLogged: recentCalls.length,
            pendingFollowUpsCount: pendingFollowUps.length
          },
          callerPerformance,
          recentCalls: recentCalls.map(formatCallLog),
          pendingFollowUps: pendingFollowUps.map(formatFollowUp),
          recentImports
        },
        200,
        request,
        env
      );
    }

    // GET /admin/audit-logs
    if (path === '/admin/audit-logs' && request.method === 'GET') {
      let auditLogs = [];
      try {
        const { results = [] } = await db
          .prepare('SELECT * FROM sales_audit_logs ORDER BY id DESC LIMIT 100')
          .all();
        auditLogs = results;
      } catch {
        auditLogs = [];
      }
      return jsonResponse({ success: true, auditLogs }, 200, request, env);
    }
  }

  return jsonResponse({ success: false, error: 'Route not found.' }, 404, request, env);
}

export default {
  async fetch(request, env) {
    return handleSalesHubRequest(request, env);
  }
};
