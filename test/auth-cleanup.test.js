import assert from 'node:assert/strict';
import {
  evaluateAuthCleanupEligibility,
  buildAuthCleanupDryRunPreview,
  executeSafeAuthCleanupForUser
} from '../api/_lib/authCleanup.js';
import { validateCertificateEligibility } from '../api/_lib/certificateUtils.js';

/**
 * In-memory dummy Supabase client simulating auth.users, students, registrations,
 * lms_submissions, lms_student_progress, email_outbox, certificates, team_members,
 * cold_leads, and auth_cleanup_logs — including simulated ON DELETE CASCADE trap
 * so we PROVE our pre-unlink safeguard prevents data loss!
 */
function createDummySupabase({ failNextDelete = false } = {}) {
  const state = {
    failNextDelete,
    authUsers: new Map([
      [
        'auth-dummy-eligible',
        { id: 'auth-dummy-eligible', email: 'dummy.completed@example.com', user_metadata: { full_name: 'Dummy Completed Intern' } }
      ],
      [
        'auth-dummy-partner',
        { id: 'auth-dummy-partner', email: 'dummy.partner@example.com', user_metadata: { full_name: 'Dummy Growth Partner', role: 'growth_partner' } }
      ],
      [
        'auth-dummy-admin',
        { id: 'auth-dummy-admin', email: 'ceo@dakhedusolutions.in', user_metadata: { full_name: 'DAKH Admin' } }
      ],
      [
        'auth-dummy-dual',
        { id: 'auth-dummy-dual', email: 'dummy.dual@example.com', user_metadata: { full_name: 'Dummy Dual Intern' } }
      ],
      [
        'auth-dummy-scheduled',
        { id: 'auth-dummy-scheduled', email: 'dummy.scheduled@example.com', user_metadata: { full_name: 'Dummy Scheduled Intern' } }
      ]
    ]),
    students: [
      {
        id: 'stu-eligible',
        auth_id: 'auth-dummy-eligible',
        registration_id: 'reg-eligible',
        full_name: 'Dummy Completed Intern',
        email: 'dummy.completed@example.com',
        intern_number: 'DES/INT/2026/9001',
        domain: 'Full Stack Web Development',
        status: 'Completed',
        end_date: '2026-01-30',
        password: null
      },
      {
        id: 'stu-partner',
        auth_id: 'auth-dummy-partner',
        registration_id: 'reg-partner',
        full_name: 'Dummy Growth Partner',
        email: 'dummy.partner@example.com',
        intern_number: 'DES/INT/2026/9002',
        domain: 'AI & ML',
        status: 'Completed',
        end_date: '2026-01-30',
        password: null
      },
      {
        id: 'stu-dual-1',
        auth_id: 'auth-dummy-dual',
        registration_id: 'reg-dual-1',
        full_name: 'Dummy Dual Intern',
        email: 'dummy.dual@example.com',
        intern_number: 'DES/INT/2026/9003',
        domain: 'Python',
        status: 'Completed',
        end_date: '2026-01-30',
        password: null
      },
      {
        id: 'stu-dual-2',
        auth_id: 'auth-dummy-dual',
        registration_id: 'reg-dual-2',
        full_name: 'Dummy Dual Intern',
        email: 'dummy.dual@example.com',
        intern_number: 'DES/INT/2026/9004',
        domain: 'Cloud Computing',
        status: 'Active',
        end_date: '2027-02-28',
        password: null
      },
      {
        id: 'stu-scheduled',
        auth_id: 'auth-dummy-scheduled',
        registration_id: 'reg-scheduled',
        full_name: 'Dummy Scheduled Intern',
        email: 'dummy.scheduled@example.com',
        intern_number: 'DES/INT/2026/9005',
        domain: 'Data Science',
        status: 'Completed',
        end_date: '2027-01-30',
        password: null
      }
    ],
    registrations: [
      {
        id: 'reg-eligible',
        full_name: 'Dummy Completed Intern',
        email: 'dummy.completed@example.com',
        intern_number: 'DES/INT/2026/9001',
        domain: 'Full Stack Web Development',
        status: 'Approved',
        end_date: '2026-01-30',
        cert_email_status: 'sent',
        cert_email_sent_at: '2026-01-31T10:00:00Z'
      },
      {
        id: 'reg-partner',
        full_name: 'Dummy Growth Partner',
        email: 'dummy.partner@example.com',
        intern_number: 'DES/INT/2026/9002',
        domain: 'AI & ML',
        status: 'Approved',
        end_date: '2026-01-30',
        cert_email_status: 'sent',
        cert_email_sent_at: '2026-01-31T10:00:00Z'
      },
      {
        id: 'reg-dual-1',
        full_name: 'Dummy Dual Intern',
        email: 'dummy.dual@example.com',
        intern_number: 'DES/INT/2026/9003',
        domain: 'Python',
        status: 'Approved',
        end_date: '2026-01-30',
        cert_email_status: 'sent',
        cert_email_sent_at: '2026-01-31T10:00:00Z'
      },
      {
        id: 'reg-dual-2',
        full_name: 'Dummy Dual Intern',
        email: 'dummy.dual@example.com',
        intern_number: 'DES/INT/2026/9004',
        domain: 'Cloud Computing',
        status: 'Approved',
        end_date: '2027-02-28',
        cert_email_status: null,
        cert_email_sent_at: null
      },
      {
        id: 'reg-scheduled',
        full_name: 'Dummy Scheduled Intern',
        email: 'dummy.scheduled@example.com',
        intern_number: 'DES/INT/2026/9005',
        domain: 'Data Science',
        status: 'Approved',
        end_date: '2027-01-30',
        cert_email_status: 'scheduled',
        cert_email_sent_at: null
      }
    ],
    lms_submissions: [
      { id: 'sub-1', student_id: 'stu-eligible', status: 'Approved', github_link: 'https://github.com/dummy/proj' }
    ],
    lms_student_progress: [
      { id: 'prog-1', student_id: 'stu-eligible', module_id: 'mod-1', is_completed: true }
    ],
    email_outbox: [
      {
        id: 'out-1',
        registration_id: 'reg-eligible',
        event_type: 'CERTIFICATE_DISPATCH',
        status: 'sent',
        payload: { certificateId: 'DES/CERT/2026/9001', certificateType: 'completion' },
        processed_at: '2026-01-31T10:00:00Z'
      },
      {
        id: 'out-2',
        registration_id: 'reg-scheduled',
        event_type: 'CERTIFICATE_DISPATCH',
        status: 'scheduled',
        payload: { certificateId: 'DES/CERT/2026/9005', scheduledForYmd: '2027-01-30' },
        processed_at: null
      }
    ],
    certificates: [],
    team_members: [],
    cold_leads: [],
    auth_cleanup_logs: []
  };

  function makeQuery(tableName) {
    const filters = [];
    let pendingUpdate = null;
    let pendingInsert = null;
    let countHead = false;

    const applyFilters = (rows) =>
      rows.filter((row) =>
        filters.every((f) => {
          const val = row[f.col];
          if (f.op === 'eq') return val === f.val;
          if (f.op === 'neq') return val !== f.val;
          if (f.op === 'ilike') return String(val || '').toLowerCase() === String(f.val || '').toLowerCase();
          if (f.op === 'in') return f.val.includes(val);
          return true;
        })
      );

    const exec = () => {
      const table = state[tableName] || [];
      if (pendingInsert) {
        const created = { id: `log-${table.length + 1}`, ...pendingInsert };
        table.push(created);
        return { data: created, error: null };
      }
      if (pendingUpdate) {
        const matched = applyFilters(table);
        for (const r of matched) Object.assign(r, pendingUpdate);
        return { data: matched[0] || null, error: null };
      }
      const matched = applyFilters(table);
      if (countHead) return { count: matched.length, data: null, error: null };
      return { data: matched, error: null };
    };

    const q = {
      select(_cols, opts) {
        if (opts?.head) countHead = true;
        return q;
      },
      eq(col, val) {
        filters.push({ op: 'eq', col, val });
        return q;
      },
      neq(col, val) {
        filters.push({ op: 'neq', col, val });
        return q;
      },
      ilike(col, val) {
        filters.push({ op: 'ilike', col, val });
        return q;
      },
      in(col, val) {
        filters.push({ op: 'in', col, val });
        return q;
      },
      order() {
        return q;
      },
      limit() {
        return q;
      },
      update(payload) {
        pendingUpdate = payload;
        return q;
      },
      insert(payload) {
        pendingInsert = payload;
        return q;
      },
      upsert(payload) {
        pendingInsert = payload;
        return q;
      },
      maybeSingle() {
        const res = exec();
        if (Array.isArray(res.data)) return Promise.resolve({ data: res.data[0] || null, error: null });
        return Promise.resolve(res);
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
    from: (tableName) => makeQuery(tableName),
    auth: {
      admin: {
        listUsers: async () => ({
          data: { users: Array.from(state.authUsers.values()) },
          error: null
        }),
        getUserById: async (id) => {
          const u = state.authUsers.get(id);
          if (!u) return { data: null, error: { message: 'User not found (404)' } };
          return { data: { user: u }, error: null };
        },
        deleteUser: async (id) => {
          if (state.failNextDelete) {
            state.failNextDelete = false;
            return { data: null, error: { message: 'Simulated transient Supabase Auth error' } };
          }
          // SIMULATE OLD ON DELETE CASCADE TRAP:
          // If any student row STILL has auth_id === id, cascade-delete it to PROVE pre-unlink worked!
          const cascadedStudents = state.students.filter((s) => s.auth_id === id);
          if (cascadedStudents.length > 0) {
            const cascadedIds = new Set(cascadedStudents.map((s) => s.id));
            state.students = state.students.filter((s) => !cascadedIds.has(s.id));
            state.lms_submissions = state.lms_submissions.filter((sub) => !cascadedIds.has(sub.student_id));
            state.lms_student_progress = state.lms_student_progress.filter((p) => !cascadedIds.has(p.student_id));
          }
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

console.log('\n[Test Suite] Safe Intern Auth Account Cleanup (Dummy Accounts)');

await test('1. Dry-run preview identifies ONLY truly eligible completed intern & deletes ZERO accounts', async () => {
  const dummy = createDummySupabase();
  const preview = await buildAuthCleanupDryRunPreview({ client: dummy });

  assert.equal(preview.dryRun, true);
  assert.equal(preview.summary.totalAuthUsersScanned, 5);
  assert.equal(preview.summary.eligibleCount, 1);
  assert.equal(preview.eligible[0].authUserId, 'auth-dummy-eligible');
  assert.equal(preview.eligible[0].certificateId, 'DES/CERT/2026/9001');
  assert.equal(preview.summary.protectedOrSkippedCount, 4);

  // Confirm ZERO mutations occurred in dry-run
  assert.equal(dummy.state.authUsers.size, 5);
  assert.equal(dummy.state.students.find((s) => s.id === 'stu-eligible').auth_id, 'auth-dummy-eligible');
});

await test('2. Protects active Growth Partners, Admins, Dual-Internship students, and Scheduled-Cert interns', async () => {
  const dummy = createDummySupabase();
  const preview = await buildAuthCleanupDryRunPreview({ client: dummy });
  const byId = new Map(preview.protectedOrSkipped.map((p) => [p.authUserId, p.reason]));

  assert.equal(byId.get('auth-dummy-partner'), 'PROTECTED_GROWTH_PARTNER');
  assert.equal(byId.get('auth-dummy-admin'), 'PROTECTED_ADMIN_ACCOUNT');
  assert.equal(byId.get('auth-dummy-dual'), 'HAS_ACTIVE_INTERNSHIP');
  assert.equal(byId.get('auth-dummy-scheduled'), 'CERTIFICATE_SCHEDULED_NOT_ISSUED');
});

await test('3. Safe cleanup pre-unlinks auth_id BEFORE deleteUser & preserves student, LMS submissions, progress, and cert verification', async () => {
  const dummy = createDummySupabase();
  const outcome = await executeSafeAuthCleanupForUser({
    authUserId: 'auth-dummy-eligible',
    triggeredBy: 'admin@dakhedusolutions.in',
    client: dummy
  });

  assert.equal(outcome.success, true);
  assert.equal(outcome.status, 'deleted');
  // Auth user is removed
  assert.equal(dummy.state.authUsers.has('auth-dummy-eligible'), false);

  // Student record, LMS submissions, and progress are 100% PRESERVED (not cascade-deleted!)
  const preservedStudent = dummy.state.students.find((s) => s.id === 'stu-eligible');
  assert.ok(preservedStudent, 'Student row must be preserved');
  assert.equal(preservedStudent.auth_id, null, 'Student auth_id must be cleanly set to null');
  assert.equal(dummy.state.lms_submissions.length, 1, 'LMS submissions must be preserved');
  assert.equal(dummy.state.lms_student_progress.length, 1, 'LMS progress must be preserved');

  // Certificate verification works completely independently of Auth account
  const reg = dummy.state.registrations.find((r) => r.id === 'reg-eligible');
  const certCheck = validateCertificateEligibility({
    registration: reg,
    student: preservedStudent,
    mode: 'verify'
  });
  assert.equal(certCheck.eligible, true, 'Certificate verification must continue working after Auth cleanup');
});

await test('4. Attempting to force-delete a Growth Partner or Admin directly is blocked server-side', async () => {
  const dummy = createDummySupabase();
  const partnerAttempt = await executeSafeAuthCleanupForUser({
    authUserId: 'auth-dummy-partner',
    triggeredBy: 'admin@dakhedusolutions.in',
    client: dummy
  });
  assert.equal(partnerAttempt.success, false);
  assert.equal(partnerAttempt.status, 'skipped');
  assert.equal(partnerAttempt.reason, 'PROTECTED_GROWTH_PARTNER');
  assert.equal(dummy.state.authUsers.has('auth-dummy-partner'), true);

  const adminAttempt = await executeSafeAuthCleanupForUser({
    authUserId: 'auth-dummy-admin',
    triggeredBy: 'admin@dakhedusolutions.in',
    client: dummy
  });
  assert.equal(adminAttempt.success, false);
  assert.equal(adminAttempt.reason, 'PROTECTED_ADMIN_ACCOUNT');
  assert.equal(dummy.state.authUsers.has('auth-dummy-admin'), true);
});

await test('5. Failed cleanup restores students.auth_id, records failure log, and succeeds cleanly on safe retry', async () => {
  const dummy = createDummySupabase({ failNextDelete: true });

  // First attempt fails
  const failedAttempt = await executeSafeAuthCleanupForUser({
    authUserId: 'auth-dummy-eligible',
    triggeredBy: 'admin@dakhedusolutions.in',
    client: dummy
  });
  assert.equal(failedAttempt.success, false);
  assert.equal(failedAttempt.status, 'failed');

  // auth_id restored & auth user still present
  assert.equal(dummy.state.authUsers.has('auth-dummy-eligible'), true);
  assert.equal(dummy.state.students.find((s) => s.id === 'stu-eligible').auth_id, 'auth-dummy-eligible');

  // Failure recorded in auth_cleanup_logs
  const failedLog = dummy.state.auth_cleanup_logs.find((l) => l.status === 'failed');
  assert.ok(failedLog, 'Failed cleanup must be recorded in auth_cleanup_logs');

  // Safe retry succeeds
  const retryAttempt = await executeSafeAuthCleanupForUser({
    authUserId: 'auth-dummy-eligible',
    triggeredBy: 'admin@dakhedusolutions.in',
    existingLogId: failedLog.id,
    previousAttempts: failedLog.attempts,
    client: dummy
  });
  assert.equal(retryAttempt.success, true);
  assert.equal(retryAttempt.status, 'deleted');
  assert.equal(dummy.state.authUsers.has('auth-dummy-eligible'), false);
  assert.equal(dummy.state.students.find((s) => s.id === 'stu-eligible').auth_id, null);
  assert.equal(dummy.state.auth_cleanup_logs[0].status, 'deleted');
  assert.equal(dummy.state.auth_cleanup_logs[0].attempts, 2);
});

await test('6. Pure evaluator blocks non-intern accounts and team_members', () => {
  const res1 = evaluateAuthCleanupEligibility({
    authUser: { id: 'u1', email: 'random@example.com', user_metadata: {} },
    studentRecords: [],
    registrationRecords: []
  });
  assert.equal(res1.eligible, false);
  assert.equal(res1.reason, 'NOT_AN_INTERN_ACCOUNT');

  const res2 = evaluateAuthCleanupEligibility({
    authUser: { id: 'u2', email: 'mentor@dakhedusolutions.in', user_metadata: {} },
    studentRecords: [{ id: 's2', status: 'Completed' }],
    registrationRecords: [{ id: 'r2', status: 'Approved', cert_email_status: 'sent' }],
    teamMemberRow: { email: 'mentor@dakhedusolutions.in', role: 'mentor' }
  });
  assert.equal(res2.eligible, false);
  assert.equal(res2.reason, 'PROTECTED_TEAM_MEMBER');
});

console.log(`\n✅ All ${passed} dummy-account Auth Cleanup tests passed!\n`);
