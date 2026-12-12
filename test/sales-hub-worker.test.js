import assert from 'node:assert/strict';
import {
  handleSalesHubRequest,
  planWorkloadBalancedAssignment
} from '../cloudflare-sales-hub/worker.js';
import { parseCsvText } from '../src/utils/leadFileParser.js';

/**
 * In-memory Cloudflare D1 mock matching the EXACT LIVE `dakh-sales-hub` schema
 * plus auto-assignment tables (`sales_hub_settings`, `sales_callers`, `sales_assignment_locks`).
 */
function createLiveAlignedMockD1() {
  let seq = 1;
  const tables = {
    business_leads: [],
    lead_assignments: [],
    call_logs: [],
    follow_ups: [],
    contact_preferences: [],
    lead_imports: [],
    sales_audit_logs: [],
    sales_hub_settings: [
      {
        id: 1,
        auto_assign_enabled: 0,
        daily_assignment_limit: null,
        require_verified_permission: 1,
        updated_by: 'system',
        updated_at: new Date().toISOString()
      }
    ],
    sales_callers: [],
    sales_assignment_locks: []
  };

  function prepare(sql) {
    const cleanSql = sql.replace(/\s+/g, ' ').trim();
    let params = [];

    const execute = () => {
      if (/^SELECT 1 AS ok$/i.test(cleanSql)) {
        return { first: { ok: 1 }, results: [{ ok: 1 }], lastId: 0 };
      }

      if (/^SELECT \* FROM sales_hub_settings/i.test(cleanSql)) {
        const row = tables.sales_hub_settings.find((s) => s.id === 1) || null;
        return { first: row, results: row ? [row] : [], lastId: 0 };
      }

      if (/^INSERT INTO sales_hub_settings/i.test(cleanSql)) {
        const [auto_assign_enabled, daily_assignment_limit, require_verified_permission, updated_by, updated_at] =
          params;
        const row = tables.sales_hub_settings.find((s) => s.id === 1);
        if (row) {
          row.auto_assign_enabled = auto_assign_enabled;
          row.daily_assignment_limit = daily_assignment_limit;
          row.require_verified_permission = require_verified_permission;
          row.updated_by = updated_by;
          row.updated_at = updated_at;
        } else {
          tables.sales_hub_settings.push({
            id: 1,
            auto_assign_enabled,
            daily_assignment_limit,
            require_verified_permission,
            updated_by,
            updated_at
          });
        }
        return { first: null, results: [], lastId: 1, changes: 1 };
      }

      if (/^SELECT \* FROM sales_callers/i.test(cleanSql)) {
        return { first: tables.sales_callers[0] || null, results: [...tables.sales_callers], lastId: 0 };
      }

      if (/^INSERT INTO sales_callers/i.test(cleanSql)) {
        const [auth_id, email, full_name, role, sales_enabled, updated_by, updated_at] = params;
        const existing = tables.sales_callers.find((c) => c.auth_id === auth_id);
        if (existing) {
          existing.email = email;
          existing.full_name = full_name;
          existing.role = role;
          existing.sales_enabled = sales_enabled;
          existing.updated_by = updated_by;
          existing.updated_at = updated_at;
        } else {
          tables.sales_callers.push({ auth_id, email, full_name, role, sales_enabled, updated_by, updated_at });
        }
        return { first: null, results: [], lastId: 0, changes: 1 };
      }

      if (/^DELETE FROM sales_assignment_locks WHERE lock_key = 'auto_assign' AND expires_at <= \?/i.test(cleanSql)) {
        const [nowIso] = params;
        const before = tables.sales_assignment_locks.length;
        tables.sales_assignment_locks = tables.sales_assignment_locks.filter(
          (l) => !(l.lock_key === 'auto_assign' && l.expires_at <= nowIso)
        );
        return { first: null, results: [], lastId: 0, changes: before - tables.sales_assignment_locks.length };
      }

      if (/^DELETE FROM sales_assignment_locks WHERE lock_key = 'auto_assign'$/i.test(cleanSql)) {
        const before = tables.sales_assignment_locks.length;
        tables.sales_assignment_locks = tables.sales_assignment_locks.filter((l) => l.lock_key !== 'auto_assign');
        return { first: null, results: [], lastId: 0, changes: before - tables.sales_assignment_locks.length };
      }

      if (/^INSERT OR IGNORE INTO sales_assignment_locks/i.test(cleanSql)) {
        const [locked_by, expires_at] = params;
        const exists = tables.sales_assignment_locks.some((l) => l.lock_key === 'auto_assign');
        if (exists) {
          return { first: null, results: [], lastId: 0, changes: 0 };
        }
        tables.sales_assignment_locks.push({ lock_key: 'auto_assign', locked_by, expires_at });
        return { first: null, results: [], lastId: 0, changes: 1 };
      }

      if (/^SELECT id, permission_status, reason FROM contact_preferences/i.test(cleanSql)) {
        const [leadId, phone, email] = params;
        const found = [...tables.contact_preferences]
          .reverse()
          .find(
            (o) =>
              (leadId !== -1 && o.lead_id === leadId) ||
              (o.phone_normalized && o.phone_normalized === phone) ||
              (o.email_normalized && o.email_normalized === email)
          );
        return { first: found || null, results: found ? [found] : [], lastId: 0 };
      }

      if (/^SELECT id FROM business_leads WHERE phone_normalized = \?/i.test(cleanSql)) {
        const found = tables.business_leads.find((l) => l.phone_normalized === params[0]) || null;
        return { first: found, results: found ? [found] : [], lastId: 0 };
      }

      if (/^INSERT INTO lead_imports/i.test(cleanSql)) {
        const id = seq++;
        const [file_name, imported_by, total_rows, imported_at] = params;
        tables.lead_imports.push({
          id,
          file_name,
          imported_by,
          total_rows,
          successful_rows: 0,
          skipped_rows: 0,
          failed_rows: 0,
          imported_at
        });
        return { first: null, results: [], lastId: id };
      }

      if (/^UPDATE lead_imports SET successful_rows =/i.test(cleanSql)) {
        const [succ, skip, fail, id] = params;
        const row = tables.lead_imports.find((i) => i.id === id);
        if (row) {
          row.successful_rows = succ;
          row.skipped_rows = skip;
          row.failed_rows = fail;
        }
        return { first: null, results: [], lastId: 0 };
      }

      if (/^SELECT \* FROM lead_imports/i.test(cleanSql)) {
        return { first: tables.lead_imports[0] || null, results: [...tables.lead_imports], lastId: 0 };
      }

      if (/^INSERT INTO business_leads/i.test(cleanSql)) {
        const id = seq++;
        const [
          business_name,
          category,
          city,
          address,
          phone,
          phone_normalized,
          email,
          website_url,
          approach_strategy,
          source,
          import_batch_id,
          contact_permission,
          do_not_call,
          status,
          assigned_to_auth_id,
          assigned_to_email,
          assigned_to_name,
          created_at,
          updated_at
        ] = params;
        tables.business_leads.push({
          id,
          business_name,
          category,
          city,
          address,
          phone,
          phone_normalized,
          email,
          website_url,
          approach_strategy,
          customer_requirements: null,
          source,
          import_batch_id,
          contact_permission,
          do_not_call,
          status,
          assigned_to_auth_id,
          assigned_to_email,
          assigned_to_name,
          last_called_at: null,
          created_at,
          updated_at
        });
        return { first: null, results: [], lastId: id };
      }

      if (/^UPDATE business_leads SET assigned_to_auth_id = .* AND COALESCE\(do_not_call, 0\) = 0/i.test(cleanSql)) {
        const [authId, email, name, updatedAt, id] = params;
        const row = tables.business_leads.find((l) => l.id === id);
        const isUnassigned = row && !String(row.assigned_to_auth_id || '').trim() && !String(row.assigned_to_email || '').trim();
        const perm = String(row?.contact_permission || '').toLowerCase();
        const notOpted = row && Number(row.do_not_call || 0) === 0 && perm !== 'opted_out' && perm !== 'denied';
        if (isUnassigned && notOpted) {
          row.assigned_to_auth_id = authId;
          row.assigned_to_email = email;
          row.assigned_to_name = name;
          row.updated_at = updatedAt;
          return { first: null, results: [], lastId: 0, changes: 1 };
        }
        return { first: null, results: [], lastId: 0, changes: 0 };
      }

      if (/^UPDATE business_leads SET assigned_to_auth_id =/i.test(cleanSql)) {
        const [authId, email, name, updatedAt, id] = params;
        const row = tables.business_leads.find((l) => l.id === id);
        if (row) {
          row.assigned_to_auth_id = authId;
          row.assigned_to_email = email;
          row.assigned_to_name = name;
          row.updated_at = updatedAt;
        }
        return { first: null, results: [], lastId: 0, changes: row ? 1 : 0 };
      }

      if (/^UPDATE business_leads SET contact_permission =/i.test(cleanSql)) {
        const [permStatus, updatedAt, id] = params;
        const row = tables.business_leads.find((l) => l.id === id);
        if (row) {
          row.contact_permission = permStatus;
          row.updated_at = updatedAt;
        }
        return { first: null, results: [], lastId: 0, changes: row ? 1 : 0 };
      }

      if (/^UPDATE business_leads SET do_not_call = 1/i.test(cleanSql)) {
        const [updatedAt, id] = params;
        const row = tables.business_leads.find((l) => l.id === id);
        if (row) {
          row.do_not_call = 1;
          row.contact_permission = 'opted_out';
          row.status = 'Opted Out';
          row.updated_at = updatedAt;
        }
        return { first: null, results: [], lastId: 0 };
      }

      if (/^UPDATE business_leads SET status = \?, customer_requirements =/i.test(cleanSql)) {
        const [status, reqs, lastCalled, updatedAt, id] = params;
        const row = tables.business_leads.find((l) => l.id === id);
        if (row) {
          row.status = status;
          if (reqs) row.customer_requirements = reqs;
          row.last_called_at = lastCalled;
          row.updated_at = updatedAt;
        }
        return { first: null, results: [], lastId: 0 };
      }

      if (/^SELECT \* FROM business_leads WHERE id = \?/i.test(cleanSql)) {
        const found = tables.business_leads.find((l) => l.id === params[0]) || null;
        return { first: found, results: found ? [found] : [], lastId: 0 };
      }

      if (/^SELECT \* FROM business_leads WHERE \(assigned_to_auth_id IS NULL/i.test(cleanSql)) {
        const rows = tables.business_leads.filter(
          (l) => !String(l.assigned_to_auth_id || '').trim() && !String(l.assigned_to_email || '').trim()
        );
        return { first: rows[0] || null, results: rows, lastId: 0 };
      }

      if (/^SELECT id, status, do_not_call, assigned_to_auth_id, assigned_to_email, assigned_to_name FROM business_leads/i.test(cleanSql)) {
        const rows = tables.business_leads.filter(
          (l) => String(l.assigned_to_auth_id || '').trim() || String(l.assigned_to_email || '').trim()
        );
        return { first: rows[0] || null, results: rows, lastId: 0 };
      }

      if (/^SELECT \* FROM business_leads WHERE \(assigned_to_auth_id = \? OR lower\(assigned_to_email\) = \?\)/i.test(cleanSql)) {
        const [authId, email, statusFilter] = params;
        const rows = tables.business_leads.filter((l) => {
          const owned = l.assigned_to_auth_id === authId || String(l.assigned_to_email || '').toLowerCase() === email;
          if (!owned) return false;
          if (statusFilter) return String(l.status || '').toLowerCase() === statusFilter.toLowerCase();
          return true;
        });
        return { first: rows[0] || null, results: rows, lastId: 0 };
      }

      if (/^SELECT .* FROM business_leads/i.test(cleanSql)) {
        return { first: tables.business_leads[0] || null, results: [...tables.business_leads], lastId: 0 };
      }

      if (/^SELECT lead_id, assigned_to, assigned_at FROM lead_assignments WHERE assigned_at >= \?/i.test(cleanSql)) {
        const [sinceIso] = params;
        const rows = tables.lead_assignments.filter((a) => a.assigned_at >= sinceIso);
        return { first: rows[0] || null, results: rows, lastId: 0 };
      }

      if (/^UPDATE lead_assignments SET status = 'reassigned' WHERE lead_id = \?/i.test(cleanSql)) {
        const [leadId] = params;
        for (const a of tables.lead_assignments) {
          if (a.lead_id === leadId && a.status === 'active') {
            a.status = 'reassigned';
          }
        }
        return { first: null, results: [], lastId: 0 };
      }

      if (/^INSERT INTO lead_assignments/i.test(cleanSql)) {
        const id = seq++;
        const [lead_id, assigned_to, assigned_by, assigned_at] = params;
        tables.lead_assignments.push({ id, lead_id, assigned_to, assigned_by, status: 'active', assigned_at });
        return { first: null, results: [], lastId: id };
      }

      if (/^INSERT INTO call_logs/i.test(cleanSql)) {
        const id = seq++;
        const [
          lead_id,
          caller_id,
          caller_email,
          caller_name,
          call_status,
          conversation_notes,
          customer_requirements,
          estimated_budget,
          follow_up_date,
          called_at
        ] = params;
        tables.call_logs.push({
          id,
          lead_id,
          caller_id,
          caller_email,
          caller_name,
          call_status,
          conversation_notes,
          customer_requirements,
          estimated_budget,
          follow_up_date,
          called_at
        });
        return { first: null, results: [], lastId: id };
      }

      if (/^SELECT \* FROM call_logs WHERE lead_id = \?/i.test(cleanSql)) {
        const rows = tables.call_logs.filter((c) => c.lead_id === params[0]);
        return { first: rows[0] || null, results: rows, lastId: 0 };
      }

      if (/^SELECT \* FROM call_logs WHERE \(caller_id = \?/i.test(cleanSql)) {
        const [authId, email] = params;
        const rows = tables.call_logs.filter(
          (c) => c.caller_id === authId || String(c.caller_email || '').toLowerCase() === email
        );
        return { first: rows[0] || null, results: rows, lastId: 0 };
      }

      if (/^SELECT \* FROM call_logs ORDER BY/i.test(cleanSql)) {
        return { first: tables.call_logs[0] || null, results: [...tables.call_logs], lastId: 0 };
      }

      if (/^INSERT INTO follow_ups/i.test(cleanSql)) {
        const id = seq++;
        const [lead_id, caller_id, caller_email, scheduled_at, notes, created_at, updated_at] = params;
        tables.follow_ups.push({
          id,
          lead_id,
          caller_id,
          caller_email,
          scheduled_at,
          notes,
          status: 'pending',
          created_at,
          updated_at
        });
        return { first: null, results: [], lastId: id };
      }

      if (/^UPDATE follow_ups SET status = 'cancelled'/i.test(cleanSql)) {
        const [updatedAt, leadId] = params;
        for (const f of tables.follow_ups) {
          if (f.lead_id === leadId && f.status.toLowerCase() === 'pending') {
            f.status = 'cancelled';
            f.updated_at = updatedAt;
          }
        }
        return { first: null, results: [], lastId: 0 };
      }

      if (/^SELECT \* FROM follow_ups WHERE lead_id = \?/i.test(cleanSql)) {
        const rows = tables.follow_ups.filter((f) => f.lead_id === params[0]);
        return { first: rows[0] || null, results: rows, lastId: 0 };
      }

      if (/^SELECT \* FROM follow_ups WHERE \(caller_id = \?/i.test(cleanSql)) {
        const [authId, email] = params;
        const rows = tables.follow_ups.filter(
          (f) => f.status.toLowerCase() === 'pending' && (f.caller_id === authId || String(f.caller_email || '').toLowerCase() === email)
        );
        return { first: rows[0] || null, results: rows, lastId: 0 };
      }

      if (/^SELECT \* FROM follow_ups WHERE lower\(status\) = 'pending'/i.test(cleanSql)) {
        const rows = tables.follow_ups.filter((f) => f.status.toLowerCase() === 'pending');
        return { first: rows[0] || null, results: rows, lastId: 0 };
      }

      if (/^INSERT INTO contact_preferences/i.test(cleanSql)) {
        const id = seq++;
        const isAdminVerify = cleanSql.includes("'admin_verification'");
        const [lead_id, permission_status, permission_source, updated_by, updated_at, phone_normalized, email_normalized, reason] =
          isAdminVerify
            ? [params[0], params[1], 'admin_verification', params[2], params[3], params[4], params[5], params[6]]
            : [params[0], 'opted_out', 'caller_opt_out', params[1], params[2], params[3], params[4], params[5]];
        tables.contact_preferences.push({
          id,
          lead_id,
          permission_status,
          permission_source,
          updated_by,
          updated_at,
          phone_normalized,
          email_normalized,
          reason
        });
        return { first: null, results: [], lastId: id };
      }

      if (/^INSERT INTO sales_audit_logs/i.test(cleanSql)) {
        const id = seq++;
        const [actor_auth_id, actor_email, action, target_type, target_id, details, created_at] = params;
        tables.sales_audit_logs.push({ id, actor_auth_id, actor_email, action, target_type, target_id, details, created_at });
        return { first: null, results: [], lastId: id };
      }

      return { first: null, results: [], lastId: 0 };
    };

    const stmt = {
      bind(...args) {
        params = args;
        return stmt;
      },
      async first() {
        return execute().first;
      },
      async all() {
        return { results: execute().results };
      },
      async run() {
        const res = execute();
        return { success: true, meta: { last_row_id: res.lastId, changes: res.changes ?? 1 } };
      }
    };
    return stmt;
  }

  return { tables, prepare };
}

function createMockSupabaseFetch() {
  const tokenMap = {
    'tok-admin': {
      id: 'auth-admin',
      email: 'ceo@dakhedusolutions.in',
      app_metadata: { role: 'admin' },
      user_metadata: { full_name: 'DAKH Admin' }
    },
    'tok-caller-a': {
      id: 'auth-caller-a',
      email: 'caller.a@gmail.com',
      app_metadata: { role: 'growth_partner', partner_status: 'Approved', partner_code: 'DKGP-AAA1' },
      user_metadata: { full_name: 'Caller A' }
    },
    'tok-caller-b': {
      id: 'auth-caller-b',
      email: 'caller.b@gmail.com',
      app_metadata: { role: 'growth_associate', partner_status: 'Approved', partner_code: 'DKGA-BBB2' },
      user_metadata: { full_name: 'Caller B' }
    },
    'tok-caller-c': {
      id: 'auth-caller-c',
      email: 'caller.c@gmail.com',
      app_metadata: { role: 'growth_partner', partner_status: 'Approved', partner_code: 'DKGP-CCC3' },
      user_metadata: { full_name: 'Caller C' }
    },
    'tok-pending-tampered': {
      id: 'auth-pending',
      email: 'pending@gmail.com',
      app_metadata: { role: 'growth_partner', partner_status: 'Pending' },
      user_metadata: { role: 'growth_partner', partner_status: 'Approved' }
    },
    'tok-suspended': {
      id: 'auth-suspended',
      email: 'suspended@gmail.com',
      app_metadata: { role: 'growth_partner', partner_status: 'Suspended' },
      banned_until: new Date(Date.now() + 86400_000).toISOString()
    }
  };

  return async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/auth/v1/user')) {
      const auth = opts.headers?.Authorization || '';
      const tok = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      const user = tokenMap[tok];
      if (!user) return new Response(JSON.stringify({ error: 'invalid' }), { status: 401 });
      return new Response(JSON.stringify(user), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };
}

let passed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  PASS: ${name}`);
    });
}

const d1 = createLiveAlignedMockD1();
const mockFetch = createMockSupabaseFetch();
const env = {
  DB: d1,
  SUPABASE_URL: 'https://dummy.supabase.co',
  SUPABASE_ANON_KEY: 'dummy-anon-key'
};

function makeReq(path, { method = 'GET', token = null, body = null } = {}) {
  const headers = { Origin: 'https://www.dakhedusolutions.in' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';
  return new Request(`https://steep-math-7862.dakhedusolution.workers.dev${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  });
}

const activeCallersList = [
  { authId: 'auth-caller-a', email: 'caller.a@gmail.com', fullName: 'Caller A', role: 'growth_partner', status: 'Approved' },
  { authId: 'auth-caller-b', email: 'caller.b@gmail.com', fullName: 'Caller B', role: 'growth_associate', status: 'Approved' },
  { authId: 'auth-caller-c', email: 'caller.c@gmail.com', fullName: 'Caller C', role: 'growth_partner', status: 'Approved' }
];

console.log('\n[Test Suite] Cloudflare Sales Hub Worker (Workload-Balanced Auto Assignment)');

await test('1. Health endpoint + CSV parser work cleanly', async () => {
  const res = await handleSalesHubRequest(makeReq('/'), env, mockFetch);
  assert.equal(res.status, 200);
  const rows = parseCsvText('Business Name,Phone,Location\n"Apex Clinic, Chennai",9876543210,Chennai');
  assert.equal(rows.length, 2);
  assert.equal(rows[1][0], 'Apex Clinic, Chennai');
});

await test('2. Least-privilege JWT validation blocks unauthenticated, Pending (even tampered), and Suspended accounts', async () => {
  assert.equal((await handleSalesHubRequest(makeReq('/me'), env, mockFetch)).status, 401);
  assert.equal((await handleSalesHubRequest(makeReq('/me', { token: 'tok-pending-tampered' }), env, mockFetch)).status, 403);
  assert.equal((await handleSalesHubRequest(makeReq('/me', { token: 'tok-suspended' }), env, mockFetch)).status, 403);
});

let lead1Id, lead2Id;

await test('3. Admin batch import + contact permission verification (blocks calls until verified)', async () => {
  const callerAttempt = await handleSalesHubRequest(
    makeReq('/admin/leads/import', { method: 'POST', token: 'tok-caller-a', body: { leads: [{ businessName: 'X', phone: '9000011111' }] } }),
    env,
    mockFetch
  );
  assert.equal(callerAttempt.status, 403);

  const imp = await handleSalesHubRequest(
    makeReq('/admin/leads/import', {
      method: 'POST',
      token: 'tok-admin',
      body: {
        fileName: 'chennai_clinics.xlsx',
        leads: [
          { businessName: 'Sri Sai Dental', businessType: 'Clinic', address: '12 Anna Salai', location: 'Chennai', phone: '9876500001', suggestedApproach: 'Pitch online appointment website' },
          { businessName: 'Sri Sai Dental Dup', businessType: 'Clinic', phone: '+91 98765 00001' },
          { businessName: 'Velavan Textiles', businessType: 'Retail', address: '45 T Nagar', location: 'Chennai', phone: '9876500002', suggestedApproach: 'Pitch e-commerce catalog' }
        ]
      }
    }),
    env,
    mockFetch
  );
  assert.equal(imp.status, 200);
  const impData = await imp.json();
  assert.equal(impData.importedCount, 2);
  assert.equal(impData.duplicateCount, 1);
  lead1Id = d1.tables.business_leads[0].id;
  lead2Id = d1.tables.business_leads[1].id;

  // Manually assign lead1 to Caller A and lead2 to Caller B
  await handleSalesHubRequest(
    makeReq('/admin/leads/assign', {
      method: 'POST',
      token: 'tok-admin',
      body: { leadIds: [lead1Id], assigneeAuthId: 'auth-caller-a', assigneeEmail: 'caller.a@gmail.com', assigneeName: 'Caller A' }
    }),
    env,
    mockFetch
  );
  await handleSalesHubRequest(
    makeReq('/admin/leads/assign', {
      method: 'POST',
      token: 'tok-admin',
      body: { leadIds: [lead2Id], assigneeAuthId: 'auth-caller-b', assigneeEmail: 'caller.b@gmail.com', assigneeName: 'Caller B' }
    }),
    env,
    mockFetch
  );

  // Calling is blocked until contact_permission is verified
  const unverifiedCall = await handleSalesHubRequest(
    makeReq(`/leads/${lead1Id}/call-log`, {
      method: 'POST',
      token: 'tok-caller-a',
      body: { callStatus: 'Called', notes: 'Should be blocked until verified' }
    }),
    env,
    mockFetch
  );
  assert.equal(unverifiedCall.status, 403);
  assert.equal((await unverifiedCall.json()).code, 'CONTACT_PERMISSION_UNVERIFIED');

  // Admin verifies contact permission for both leads
  const verifyRes = await handleSalesHubRequest(
    makeReq('/admin/leads/verify-permission', {
      method: 'POST',
      token: 'tok-admin',
      body: { leadIds: [lead1Id, lead2Id], permissionStatus: 'verified' }
    }),
    env,
    mockFetch
  );
  assert.equal(verifyRes.status, 200);
  assert.equal((await verifyRes.json()).updatedCount, 2);
});

await test('4. Strict caller isolation (403) + call logging with customer_requirements + Admin reports', async () => {
  const listA = await (await handleSalesHubRequest(makeReq('/leads', { token: 'tok-caller-a' }), env, mockFetch)).json();
  assert.equal(listA.leads.length, 1);
  assert.equal(listA.leads[0].business_name, 'Sri Sai Dental');

  const forbidden = await handleSalesHubRequest(makeReq(`/leads/${lead2Id}`, { token: 'tok-caller-a' }), env, mockFetch);
  assert.equal(forbidden.status, 403);
  assert.equal((await forbidden.json()).code, 'FORBIDDEN_LEAD_ACCESS');

  const callRes = await handleSalesHubRequest(
    makeReq(`/leads/${lead1Id}/call-log`, {
      method: 'POST',
      token: 'tok-caller-a',
      body: {
        callStatus: 'Interested',
        notes: 'Owner liked portfolio',
        customerRequirements: 'Needs 5-page clinic site + WhatsApp booking',
        nextFollowupAt: '2026-12-16T10:30:00Z'
      }
    }),
    env,
    mockFetch
  );
  assert.equal(callRes.status, 200);
  assert.equal(d1.tables.business_leads[0].customer_requirements, 'Needs 5-page clinic site + WhatsApp booking');

  const rep = await (await handleSalesHubRequest(makeReq('/admin/reports', { token: 'tok-admin' }), env, mockFetch)).json();
  assert.equal(rep.summary.totalLeads, 2);
  assert.equal(rep.summary.totalCallsLogged, 1);
  assert.equal(rep.summary.pendingFollowUpsCount, 1);
  assert.equal(rep.callerPerformance[0].callerName, 'Caller A');
});

await test('5. Opt-out writes to contact_preferences, cancels follow-ups, and blocks further contact & assignment', async () => {
  const optRes = await handleSalesHubRequest(
    makeReq(`/leads/${lead1Id}/opt-out`, { method: 'POST', token: 'tok-caller-a', body: { reason: 'Do not call' } }),
    env,
    mockFetch
  );
  assert.equal(optRes.status, 200);
  assert.equal(d1.tables.follow_ups[0].status, 'cancelled');

  const blocked = await handleSalesHubRequest(
    makeReq(`/leads/${lead1Id}/call-log`, { method: 'POST', token: 'tok-caller-a', body: { callStatus: 'Called', notes: 'Blocked' } }),
    env,
    mockFetch
  );
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).code, 'CONTACT_OPTED_OUT');
});

await test('6. Workload-balanced auto assignment: lowest pending first, sales_enabled filter, daily limit, lock & CSV auto-assign', async () => {
  // Pure planner check: Caller C has 0 pending, Caller B has 1, Caller A has 0 (but let's pause Caller A first)
  await handleSalesHubRequest(
    makeReq('/admin/auto-assign/settings', {
      method: 'POST',
      token: 'tok-admin',
      body: {
        autoAssignEnabled: true,
        dailyAssignmentLimit: 3,
        callerToggle: { authId: 'auth-caller-a', email: 'caller.a@gmail.com', fullName: 'Caller A', role: 'growth_partner', salesEnabled: false }
      }
    }),
    env,
    mockFetch
  );

  // Import 4 new leads (1 opted out via existing consentStatus='opted_out', 3 eligible) -> triggers automatic assignment!
  const autoImp = await handleSalesHubRequest(
    makeReq('/admin/leads/import', {
      method: 'POST',
      token: 'tok-admin',
      body: {
        fileName: 'coimbatore_batch.csv',
        markPermissionVerified: true,
        callers: activeCallersList,
        leads: [
          { businessName: 'Kovai Ortho Clinic', location: 'Coimbatore', phone: '9876511001' },
          { businessName: 'Opted Out Shop', location: 'Coimbatore', phone: '9876511002', consentStatus: 'opted_out' },
          { businessName: 'Green Leaf Spa', location: 'Coimbatore', phone: '9876511003' },
          { businessName: 'Apex Dental Studio', location: 'Coimbatore', phone: '9876511004' }
        ]
      }
    }),
    env,
    mockFetch
  );
  assert.equal(autoImp.status, 200);
  const autoData = await autoImp.json();
  assert.ok(autoData.autoAssignResult, 'Auto assignment should run automatically after CSV import when ON');
  assert.equal(autoData.autoAssignResult.assignedCount, 3);

  // Opted Out Shop remained unassigned
  const optedRow = d1.tables.business_leads.find((l) => l.business_name === 'Opted Out Shop');
  assert.equal(optedRow.assigned_to_auth_id, null);

  // Caller A (paused) got 0 new leads; Caller C (0 initial pending) got 2 leads, Caller B (1 initial pending) got 1 lead -> balanced 2 vs 2!
  const summaryC = autoData.autoAssignResult.perCallerSummary.find((c) => c.email === 'caller.c@gmail.com');
  const summaryB = autoData.autoAssignResult.perCallerSummary.find((c) => c.email === 'caller.b@gmail.com');
  const summaryA = autoData.autoAssignResult.perCallerSummary.find((c) => c.email === 'caller.a@gmail.com');
  assert.equal(summaryA, undefined, 'Paused caller must be excluded');
  assert.equal(summaryC.newlyAssigned, 2, 'Lowest workload Caller C receives 2 leads');
  assert.equal(summaryB.newlyAssigned, 1, 'Caller B receives 1 lead to balance pending workload (2 each)');

  // Concurrent assignment lock prevents overlapping runs (409 CONCURRENT_ASSIGNMENT)
  d1.tables.sales_assignment_locks.push({
    lock_key: 'auto_assign',
    locked_by: 'other-admin@dakhedusolutions.in',
    expires_at: new Date(Date.now() + 30_000).toISOString()
  });
  const lockRes = await handleSalesHubRequest(
    makeReq('/admin/auto-assign/run', { method: 'POST', token: 'tok-admin', body: { callers: activeCallersList } }),
    env,
    mockFetch
  );
  assert.equal(lockRes.status, 409);
  assert.equal((await lockRes.json()).code, 'CONCURRENT_ASSIGNMENT');
  d1.tables.sales_assignment_locks = [];

  // Preview + Daily limit unit check
  const preview = planWorkloadBalancedAssignment({
    leads: [
      { id: 901, business_name: 'L1', status: 'New', do_not_call: 0, contact_permission: 'verified' },
      { id: 902, business_name: 'L2', status: 'New', do_not_call: 0, contact_permission: 'verified' },
      { id: 903, business_name: 'L3', status: 'New', do_not_call: 0, contact_permission: 'verified' }
    ],
    callers: [
      { authId: 'u1', email: 'u1@test.com', fullName: 'U1', status: 'Approved', salesEnabled: true, pendingWorkload: 0, assignedToday: 1 }
    ],
    dailyLimit: 2
  });
  assert.equal(preview.totalPlanned, 1, 'Daily limit of 2 with 1 already assigned today allows only 1 more');
  assert.equal(preview.skippedDueToLimit, 2);
});

await test('7. Manual reassignment updates owner & assignment history while preserving call logs & follow-ups', async () => {
  // Log a call on lead2 by Caller B first
  await handleSalesHubRequest(
    makeReq(`/leads/${lead2Id}/call-log`, {
      method: 'POST',
      token: 'tok-caller-b',
      body: { callStatus: 'Follow-Up', notes: 'Speak next week', nextFollowupAt: '2026-12-20T09:00:00Z' }
    }),
    env,
    mockFetch
  );

  // Reassign lead2 from Caller B to Caller C
  const reassignRes = await handleSalesHubRequest(
    makeReq('/admin/leads/assign', {
      method: 'POST',
      token: 'tok-admin',
      body: { leadIds: [lead2Id], assigneeAuthId: 'auth-caller-c', assigneeEmail: 'caller.c@gmail.com', assigneeName: 'Caller C' }
    }),
    env,
    mockFetch
  );
  assert.equal(reassignRes.status, 200);
  const reassignJson = await reassignRes.json();
  assert.equal(reassignJson.reassignedCount, 1);

  const lead2 = d1.tables.business_leads.find((l) => l.id === lead2Id);
  assert.equal(lead2.assigned_to_auth_id, 'auth-caller-c');

  // Previous assignment row marked 'reassigned', new row 'active', existing call_logs & follow_ups intact
  const l2Assigns = d1.tables.lead_assignments.filter((a) => a.lead_id === lead2Id);
  assert.equal(l2Assigns.some((a) => a.status === 'reassigned'), true);
  assert.equal(l2Assigns.filter((a) => a.status === 'active').length, 1);
  assert.equal(d1.tables.call_logs.filter((c) => c.lead_id === lead2Id).length, 1);
  assert.equal(d1.tables.follow_ups.filter((f) => f.lead_id === lead2Id).length, 1);
});

console.log(`\n✅ All ${passed} Workload-Balanced Cloudflare Sales Hub tests passed!\n`);
