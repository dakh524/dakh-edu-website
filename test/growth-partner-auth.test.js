import assert from 'node:assert/strict';
import {
  registerGrowthPartner,
  verifyGrowthPartnerSession,
  verifyWorkspaceAdminSession,
  verifyWorkspaceSession,
  approveGrowthPartner,
  suspendGrowthPartner,
  removeGrowthPartnerSafely,
  listGrowthPartners
} from '../api/_lib/growthPartnerAuth.js';

function createDummyPartnerSupabase() {
  let seq = 1;
  const state = {
    authUsers: new Map([
      [
        'auth-admin-1',
        {
          id: 'auth-admin-1',
          email: 'ceo@dakhedusolutions.in',
          app_metadata: { role: 'admin' },
          user_metadata: { full_name: 'DAKH CEO' }
        }
      ],
      [
        'auth-intern-only',
        {
          id: 'auth-intern-only',
          email: 'intern.only@example.com',
          app_metadata: {},
          // Even if an attacker tries to tamper with user_metadata:
          user_metadata: { role: 'growth_partner', partner_status: 'Approved' }
        }
      ]
    ]),
    growth_partners: [],
    students: [],
    team_members: []
  };

  function makeQuery(tableName) {
    const filters = [];
    let pendingUpdate = null;
    let pendingUpsert = null;

    const applyFilters = (rows) =>
      rows.filter((row) =>
        filters.every((f) => {
          if (f.op === 'eq') return row[f.col] === f.val;
          if (f.op === 'ilike') return String(row[f.col] || '').toLowerCase() === String(f.val || '').toLowerCase();
          if (f.op === 'or') {
            return f.parts.some((p) => {
              if (p.op === 'eq') return row[p.col] === p.val;
              if (p.op === 'ilike') return String(row[p.col] || '').toLowerCase() === String(p.val || '').toLowerCase();
              return false;
            });
          }
          return true;
        })
      );

    const exec = () => {
      const table = state[tableName] || [];
      if (pendingUpsert) {
        const idx = table.findIndex((r) => r.email?.toLowerCase() === pendingUpsert.email?.toLowerCase());
        if (idx >= 0) {
          table[idx] = { ...table[idx], ...pendingUpsert };
          return { data: table[idx], error: null };
        }
        const created = { id: `gp-${table.length + 1}`, ...pendingUpsert };
        table.push(created);
        return { data: created, error: null };
      }
      if (pendingUpdate) {
        const matched = applyFilters(table);
        for (const r of matched) Object.assign(r, pendingUpdate);
        return { data: matched, error: null };
      }
      return { data: applyFilters(table), error: null };
    };

    const q = {
      select() {
        return q;
      },
      eq(col, val) {
        filters.push({ op: 'eq', col, val });
        return q;
      },
      ilike(col, val) {
        filters.push({ op: 'ilike', col, val });
        return q;
      },
      or(expr) {
        const parts = expr.split(',').map((chunk) => {
          const [col, op, ...rest] = chunk.split('.');
          return { col, op, val: rest.join('.') };
        });
        filters.push({ op: 'or', parts });
        return q;
      },
      update(payload) {
        pendingUpdate = payload;
        return q;
      },
      upsert(payload) {
        pendingUpsert = payload;
        return q;
      },
      maybeSingle() {
        const res = exec();
        return Promise.resolve({ data: Array.isArray(res.data) ? res.data[0] || null : res.data, error: null });
      },
      then(resolve, reject) {
        try {
          resolve(exec());
        } catch (err) {
          reject(err);
        }
      }
    };
    return q;
  }

  return {
    state,
    from: (t) => makeQuery(t),
    auth: {
      getUser: async (token) => {
        const u = state.authUsers.get(token);
        if (!u) return { data: { user: null }, error: { message: 'Invalid JWT' } };
        return { data: { user: u }, error: null };
      },
      admin: {
        createUser: async ({ email, password, app_metadata = {}, user_metadata = {} }) => {
          for (const existing of state.authUsers.values()) {
            if (existing.email === email) {
              return { data: null, error: { message: 'User already registered' } };
            }
          }
          const id = `auth-gp-${seq++}`;
          const created = {
            id,
            email,
            // Password is never stored in plaintext in metadata or DB
            _hashedPassword: `hashed:${password}`,
            app_metadata: { ...app_metadata },
            user_metadata: { ...user_metadata },
            banned_until: null,
            created_at: new Date().toISOString()
          };
          state.authUsers.set(id, created);
          return { data: { user: created }, error: null };
        },
        listUsers: async () => ({
          data: { users: Array.from(state.authUsers.values()) },
          error: null
        }),
        getUserById: async (id) => {
          const u = state.authUsers.get(id);
          if (!u) return { data: null, error: { message: 'Not found' } };
          return { data: { user: u }, error: null };
        },
        updateUserById: async (id, patch) => {
          const u = state.authUsers.get(id);
          if (!u) return { data: null, error: { message: 'Not found' } };
          if (patch.app_metadata) u.app_metadata = { ...patch.app_metadata };
          if (patch.user_metadata) u.user_metadata = { ...patch.user_metadata };
          if (patch.ban_duration === 'none') u.banned_until = null;
          else if (patch.ban_duration) u.banned_until = new Date(Date.now() + 3600_000 * 24 * 365).toISOString();
          return { data: { user: u }, error: null };
        },
        deleteUser: async (id) => {
          state.authUsers.delete(id);
          return { data: { user: null }, error: null };
        }
      }
    }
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

console.log('\n[Test Suite] Secure Growth Partner Authentication & Lifecycle');

const dummy = createDummyPartnerSupabase();
let partnerId = null;

await test('1. Registration creates Supabase Auth user with server-only app_metadata (Pending) & zero plaintext password', async () => {
  const res = await registerGrowthPartner(
    {
      fullName: 'Test Growth Partner',
      college: 'Anna University',
      phone: '9876543210',
      email: 'partner.test@gmail.com',
      password: 'StrongPassword123!'
    },
    dummy
  );

  assert.equal(res.ok, true);
  assert.equal(res.partner.role, 'growth_partner');
  assert.equal(res.partner.status, 'Pending');
  partnerId = res.partner.id;

  const authUser = dummy.state.authUsers.get(partnerId);
  assert.equal(authUser.app_metadata.role, 'growth_partner');
  assert.equal(authUser.app_metadata.partner_status, 'Pending');
  assert.equal(authUser.user_metadata.password, undefined, 'Must never store plaintext password in metadata');

  const dbRow = dummy.state.growth_partners.find((r) => r.email === 'partner.test@gmail.com');
  assert.ok(dbRow, 'Partner profile must be stored in growth_partners');
  assert.equal(dbRow.status, 'Pending');
  assert.equal(dbRow.password, undefined, 'Must never store plaintext password in DB');
});

await test('2. Pending partner is blocked from workspace & tampering with user_metadata cannot bypass approval', async () => {
  const authUser = dummy.state.authUsers.get(partnerId);
  // Simulate attacker mutating their own user_metadata
  authUser.user_metadata.partner_status = 'Approved';

  const check = await verifyGrowthPartnerSession(partnerId, dummy);
  assert.equal(check.authorized, false);
  assert.equal(check.statusCode, 403);
  assert.equal(check.code, 'PARTNER_PENDING');
});

await test('3. Unauthorized accounts (non-partner with tampered user_metadata, Admin, invalid token) are blocked', async () => {
  const tamperedIntern = await verifyGrowthPartnerSession('auth-intern-only', dummy);
  assert.equal(tamperedIntern.authorized, false);
  assert.equal(tamperedIntern.code, 'UNAUTHORIZED_ROLE');

  const adminCheck = await verifyGrowthPartnerSession('auth-admin-1', dummy);
  assert.equal(adminCheck.authorized, false);
  assert.equal(adminCheck.code, 'ADMIN_NOT_ALLOWED');

  const missingCheck = await verifyGrowthPartnerSession('', dummy);
  assert.equal(missingCheck.authorized, false);
  assert.equal(missingCheck.statusCode, 401);
});

await test('4. Admin approval enables immediate workspace login & persistent session verification', async () => {
  const approveRes = await approveGrowthPartner(partnerId, 'ceo@dakhedusolutions.in', dummy);
  assert.equal(approveRes.ok, true);

  const sessionCheck = await verifyGrowthPartnerSession(partnerId, dummy);
  assert.equal(sessionCheck.authorized, true);
  assert.equal(sessionCheck.partner.status, 'Approved');
  assert.equal(sessionCheck.partner.fullName, 'Test Growth Partner');

  const listed = await listGrowthPartners(dummy);
  const found = listed.find((p) => p.id === partnerId);
  assert.ok(found);
  assert.equal(found.status, 'Approved');
});

await test('5. Admin suspension immediately revokes workspace access & bans Auth account until reactivated', async () => {
  const suspendRes = await suspendGrowthPartner(partnerId, 'ceo@dakhedusolutions.in', dummy);
  assert.equal(suspendRes.ok, true);

  const revokedCheck = await verifyGrowthPartnerSession(partnerId, dummy);
  assert.equal(revokedCheck.authorized, false);
  assert.equal(revokedCheck.code, 'PARTNER_SUSPENDED');

  // Reactivating restores access cleanly
  const reactivateRes = await approveGrowthPartner(partnerId, 'ceo@dakhedusolutions.in', dummy);
  assert.equal(reactivateRes.ok, true);
  const restoredCheck = await verifyGrowthPartnerSession(partnerId, dummy);
  assert.equal(restoredCheck.authorized, true);
});

await test('6. Safe account removal preserves Auth account if user has another active internship, and deletes Auth ONLY when safe while preserving partner history', async () => {
  // Case A: User also has an active internship -> revoke partner role, preserve Auth account!
  dummy.state.students.push({
    id: 'stu-active-1',
    auth_id: partnerId,
    email: 'partner.test@gmail.com',
    status: 'Active'
  });

  const multiRoleRemove = await removeGrowthPartnerSafely(partnerId, 'ceo@dakhedusolutions.in', dummy);
  assert.equal(multiRoleRemove.ok, true);
  assert.equal(multiRoleRemove.authDeleted, false, 'Must NOT delete Auth user with another active internship');
  assert.equal(dummy.state.authUsers.has(partnerId), true);

  // Partner workspace access is now revoked
  const afterRevoke = await verifyGrowthPartnerSession(partnerId, dummy);
  assert.equal(afterRevoke.authorized, false);

  // Case B: Re-approve, mark internship Completed, then remove -> deletes ONLY Auth account & preserves history!
  await approveGrowthPartner(partnerId, 'ceo@dakhedusolutions.in', dummy);
  dummy.state.students[0].status = 'Completed';

  const cleanRemove = await removeGrowthPartnerSafely(partnerId, 'ceo@dakhedusolutions.in', dummy);
  assert.equal(cleanRemove.ok, true);
  assert.equal(cleanRemove.authDeleted, true);
  assert.equal(dummy.state.authUsers.has(partnerId), false, 'Auth account should be deleted');
  assert.equal(dummy.state.students.length, 1, 'Student record preserved');
  assert.equal(dummy.state.students[0].auth_id, null, 'Student auth_id unlinked cleanly');
  assert.equal(dummy.state.growth_partners.length, 1, 'Growth partner history preserved');
  assert.equal(dummy.state.growth_partners[0].auth_id, null, 'Growth partner auth_id unlinked');
  assert.equal(dummy.state.growth_partners[0].status, 'Removed');
});

await test('7. Workspace Admin authorization redirects CEO Admin to /workspace/admin and blocks partners/tampered accounts', async () => {
  // CEO Admin -> authorized for /workspace/admin
  const adminCheck = await verifyWorkspaceAdminSession('auth-admin-1', dummy);
  assert.equal(adminCheck.authorized, true);
  assert.equal(adminCheck.isAdmin, true);
  assert.equal(adminCheck.workspaceTarget, '/workspace/admin');

  const unifiedAdmin = await verifyWorkspaceSession('auth-admin-1', dummy);
  assert.equal(unifiedAdmin.authorized, true);
  assert.equal(unifiedAdmin.isAdmin, true);
  assert.equal(unifiedAdmin.workspaceTarget, '/workspace/admin');

  // Tampered intern with user_metadata.role='admin' -> blocked from /workspace/admin & /workspace/home
  const internUser = dummy.state.authUsers.get('auth-intern-only');
  internUser.user_metadata.role = 'admin';
  const tamperedAdmin = await verifyWorkspaceAdminSession('auth-intern-only', dummy);
  assert.equal(tamperedAdmin.authorized, false);
  assert.equal(tamperedAdmin.statusCode, 403);
  assert.equal(tamperedAdmin.code, 'ADMIN_REQUIRED');

  // Approved Growth Partner -> routes to /workspace/home via unified session, blocked from /workspace/admin
  const reg2 = await registerGrowthPartner(
    {
      fullName: 'Active Partner Two',
      college: 'SRM',
      phone: '9876500002',
      email: 'partner2.test@gmail.com',
      password: 'StrongPassword123!'
    },
    dummy
  );
  await approveGrowthPartner(reg2.partner.id, 'ceo@dakhedusolutions.in', dummy);

  const partnerAdminAttempt = await verifyWorkspaceAdminSession(reg2.partner.id, dummy);
  assert.equal(partnerAdminAttempt.authorized, false);
  assert.equal(partnerAdminAttempt.statusCode, 403);
  assert.equal(partnerAdminAttempt.code, 'ADMIN_REQUIRED');

  const unifiedPartner = await verifyWorkspaceSession(reg2.partner.id, dummy);
  assert.equal(unifiedPartner.authorized, true);
  assert.equal(unifiedPartner.isAdmin, false);
  assert.equal(unifiedPartner.workspaceTarget, '/workspace/home');
});

console.log(`\n✅ All ${passed} Growth Partner Auth & Security tests passed!\n`);
