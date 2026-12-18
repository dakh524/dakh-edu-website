import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  generateSecureInitialPassword,
  ensureStudentOnboardingAuth,
  auditStudentCredentials,
  recoverSingleStudentCredential
} from '../api/_lib/studentCredentialService.js';
import { getPaymentApprovalEmailHtml } from '../api/_lib/emailTemplates.js';

function createMockSupabase({ initialAuthUsers = [], initialStudents = [] } = {}) {
  const authUsers = initialAuthUsers.map((u) => ({ ...u }));
  const students = initialStudents.map((s) => ({ ...s }));
  const updatePasswordCalls = [];
  const createUserCalls = [];
  let seq = 100;

  return {
    authUsers,
    students,
    updatePasswordCalls,
    createUserCalls,
    auth: {
      admin: {
        async getUserById(id) {
          const found = authUsers.find((u) => u.id === id) || null;
          return found ? { data: { user: { ...found } }, error: null } : { data: { user: null }, error: { message: 'User not found' } };
        },
        async listUsers({ page = 1, perPage = 1000 } = {}) {
          const start = (page - 1) * perPage;
          return { data: { users: authUsers.slice(start, start + perPage) }, error: null };
        },
        async createUser({ email, password, email_confirm }) {
          createUserCalls.push({ email, password });
          const clean = email.trim().toLowerCase();
          if (authUsers.some((u) => u.email.toLowerCase() === clean)) {
            return { data: { user: null }, error: { message: 'User already registered' } };
          }
          seq += 1;
          const user = {
            id: `auth-${seq}`,
            email: clean,
            password,
            email_confirmed_at: email_confirm ? new Date().toISOString() : null
          };
          authUsers.push(user);
          return { data: { user: { ...user } }, error: null };
        },
        async updateUserById(id, attrs) {
          updatePasswordCalls.push({ id, ...attrs });
          const idx = authUsers.findIndex((u) => u.id === id);
          if (idx === -1) return { data: { user: null }, error: { message: 'User not found' } };
          authUsers[idx] = { ...authUsers[idx], ...attrs };
          return { data: { user: { ...authUsers[idx] } }, error: null };
        },
        async generateLink({ type, email }) {
          return {
            data: {
              properties: {
                action_link: `https://example.supabase.co/auth/v1/verify?type=${type}&email=${encodeURIComponent(email)}`
              }
            },
            error: null
          };
        }
      }
    },
    from(table) {
      if (table === 'growth_audit_logs') {
        return {
          async insert() {
            return { data: null, error: null };
          }
        };
      }
      assert.equal(table, 'students');
      const state = { filters: {}, updatePayload: null };
      return {
        select() {
          return this;
        },
        order() {
          return this;
        },
        eq(col, val) {
          state.filters[col] = val;
          return this;
        },
        update(payload) {
          state.updatePayload = payload;
          return {
            eq: async (col, val) => {
              for (let i = 0; i < students.length; i++) {
                if (students[i][col] === val) {
                  students[i] = { ...students[i], ...payload };
                }
              }
              return { data: null, error: null };
            }
          };
        },
        async maybeSingle() {
          const match = students.find((s) =>
            Object.entries(state.filters).every(([k, v]) => s[k] === v)
          );
          return { data: match ? { ...match } : null, error: null };
        },
        then(resolve) {
          resolve({ data: students.map((s) => ({ ...s })), error: null });
        }
      };
    }
  };
}

test('1. New student onboarding creates Auth account once with unique strong credential and setup link', async () => {
  const mock = createMockSupabase();
  const res = await ensureStudentOnboardingAuth({ email: 'new.intern@example.com' }, mock);

  assert.equal(res.isNewAccount, true);
  assert.ok(res.authId);
  assert.ok(res.initialPassword && res.initialPassword.length >= 12);
  assert.ok(res.passwordSetupLink.includes('type=recovery'));
  assert.equal(mock.authUsers.length, 1);
  assert.equal(mock.authUsers[0].password, res.initialPassword);
  assert.equal(mock.updatePasswordCalls.length, 0);
});

test('2. Resending Offer Letter / existing student NEVER overwrites existing working Auth password', async () => {
  const mock = createMockSupabase({
    initialAuthUsers: [
      { id: 'auth-existing-1', email: 'existing.intern@example.com', password: 'StudentChosenPassword!2026' }
    ]
  });

  // First resend (by auth_id)
  const res1 = await ensureStudentOnboardingAuth(
    { email: 'existing.intern@example.com', existingAuthId: 'auth-existing-1' },
    mock
  );
  // Second resend (by email only, e.g. retry without auth_id)
  const res2 = await ensureStudentOnboardingAuth(
    { email: 'existing.intern@example.com', existingAuthId: null },
    mock
  );

  assert.equal(res1.isNewAccount, false);
  assert.equal(res1.initialPassword, null);
  assert.ok(res1.passwordSetupLink);
  assert.equal(res2.isNewAccount, false);
  assert.equal(res2.initialPassword, null);
  assert.equal(mock.updatePasswordCalls.length, 0, 'Must NEVER overwrite existing Auth password on resend/retry');
  assert.equal(mock.authUsers[0].password, 'StudentChosenPassword!2026');
});

test('3. Concurrent onboarding requests do not create duplicate Auth accounts or overwrite password', async () => {
  const mock = createMockSupabase();
  const [a, b] = await Promise.all([
    ensureStudentOnboardingAuth({ email: 'race.intern@example.com' }, mock),
    ensureStudentOnboardingAuth({ email: 'race.intern@example.com' }, mock)
  ]);

  assert.equal(mock.authUsers.length, 1);
  assert.equal(a.authId, b.authId);
  assert.equal(mock.updatePasswordCalls.length, 0);
});

test('4. Read-only audit classifies mismatches without modifying any DB/Auth record or exposing passwords', async () => {
  const mock = createMockSupabase({
    initialAuthUsers: [
      { id: 'auth-ok', email: 'healthy@example.com', password: 'Secret1!' },
      { id: 'auth-unlinked', email: 'unlinked@example.com', password: 'Secret2!' },
      { id: 'auth-drift', email: 'old.email@example.com', password: 'Secret3!' }
    ],
    initialStudents: [
      { id: 's-1', auth_id: 'auth-ok', full_name: 'Healthy Intern', email: 'healthy@example.com', intern_number: 'DES/INT/2026/001', password: null, status: 'Active' },
      { id: 's-2', auth_id: null, full_name: 'Unlinked Intern', email: 'unlinked@example.com', intern_number: 'DES/INT/2026/002', password: 'OldPlaintextPassword', status: 'Active' },
      { id: 's-3', auth_id: 'auth-stale', full_name: 'Broken Link', email: 'broken@example.com', intern_number: 'DES/INT/2026/003', password: null, status: 'Active' },
      { id: 's-4', auth_id: 'auth-drift', full_name: 'Email Drift', email: 'new.email@example.com', intern_number: 'DES/INT/2026/004', password: null, status: 'Active' }
    ]
  });

  const audit = await auditStudentCredentials(mock);
  assert.equal(audit.summary.totalStudents, 4);
  assert.equal(audit.summary.healthy, 1);
  assert.equal(audit.summary.mismatchedTotal, 3);
  assert.equal(audit.summary.unlinkedExistingAuth, 1);
  assert.equal(audit.summary.brokenAuthLink, 1);
  assert.equal(audit.summary.emailMismatch, 1);
  assert.equal(audit.summary.legacyPlaintextPresent, 1);

  // Confirm ZERO mutations & ZERO plaintext leakage
  assert.equal(mock.updatePasswordCalls.length, 0);
  assert.equal(mock.createUserCalls.length, 0);
  assert.equal(JSON.stringify(audit).includes('OldPlaintextPassword'), false);
});

test('5. Individual credential recovery: setup_link preserves password; temp_password updates single student & blocks admins', async () => {
  const mock = createMockSupabase({
    initialAuthUsers: [
      { id: 'auth-103', email: 'intern103@example.com', password: 'OriginalPassword1!' }
    ],
    initialStudents: [
      { id: 'stu-103', auth_id: null, full_name: 'Intern 103', email: 'intern103@example.com', intern_number: 'DES/INT/2026/103', password: 'StalePasswordInDB', status: 'Active' },
      { id: 'stu-admin', auth_id: 'auth-ceo', full_name: 'Admin', email: 'ceo@dakhedusolutions.in', intern_number: 'DES/INT/2026/999', password: null, status: 'Active' }
    ]
  });

  // 5a. Safe setup_link mode emails recovery link strictly to verified student email WITHOUT overwriting Auth password
  const sentEmails = [];
  const mockEmailSender = async (opts) => {
    sentEmails.push(opts);
    return { id: 'mock-email-1' };
  };
  const safeRes = await recoverSingleStudentCredential(
    { studentId: 'stu-103', recoveryMode: 'setup_link', actorEmail: 'ceo@dakhedusolutions.in' },
    mock,
    mockEmailSender
  );
  assert.equal(safeRes.ok, true);
  assert.equal(safeRes.emailDispatched, true);
  assert.equal(safeRes.setupLink, undefined, 'Raw recovery link must not leak in JSON response');
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, 'intern103@example.com');
  assert.equal(mock.updatePasswordCalls.length, 0);
  assert.equal(mock.authUsers[0].password, 'OriginalPassword1!');
  assert.equal(mock.students[0].auth_id, 'auth-103');
  assert.equal(mock.students[0].password, null);

  // 5b. Explicitly authorized temp_password mode updates ONLY this student in Supabase Auth
  const tempRes = await recoverSingleStudentCredential(
    { studentId: 'stu-103', recoveryMode: 'temp_password', actorEmail: 'ceo@dakhedusolutions.in' },
    mock
  );
  assert.equal(tempRes.ok, true);
  assert.ok(tempRes.temporaryPassword);
  assert.equal(mock.updatePasswordCalls.length, 1);
  assert.equal(mock.authUsers[0].password, tempRes.temporaryPassword);
  assert.equal(mock.students[0].password, null);

  // 5c. Protected admin account is blocked (403)
  const blocked = await recoverSingleStudentCredential(
    { studentId: 'stu-admin', recoveryMode: 'temp_password', actorEmail: 'ceo@dakhedusolutions.in' },
    mock
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.statusCode, 403);
});

test('6. Offer Letter email template distinguishes new onboarding vs resent offer letter cleanly', () => {
  const newHtml = getPaymentApprovalEmailHtml({
    fullName: 'New Student',
    domain: 'Web Development',
    internNumber: 'DES/INT/2026/120',
    loginEmail: 'new@example.com',
    password: generateSecureInitialPassword(),
    passwordSetupLink: 'https://example.supabase.co/auth/v1/verify?type=recovery',
    includeCredentials: true
  });
  assert.ok(newHtml.includes('Initial Password'));
  assert.ok(newHtml.includes('Set / Reset Your Portal Password'));

  const resentHtml = getPaymentApprovalEmailHtml({
    fullName: 'Existing Student',
    domain: 'Web Development',
    internNumber: 'DES/INT/2026/103',
    loginEmail: 'existing@example.com',
    password: null,
    passwordSetupLink: 'https://example.supabase.co/auth/v1/verify?type=recovery',
    includeCredentials: true
  });
  assert.ok(resentHtml.includes('existing portal password remains active'));
  assert.ok(resentHtml.includes('Set / Reset Your Portal Password'));
  assert.equal(resentHtml.includes('Provided during registration'), false);
});

test('7. Security invariants: no premature auth.signUp in ApplyInternship, no plaintext password UI in TeamStudentManager, 12 Vercel APIs', () => {
  const root = process.cwd();
  const applySrc = fs.readFileSync(path.join(root, 'src', 'pages', 'ApplyInternship.jsx'), 'utf8');
  assert.equal(applySrc.includes('supabase.auth.signUp'), false, 'ApplyInternship must not call client-side auth.signUp');

  const managerSrc = fs.readFileSync(path.join(root, 'src', 'components', 'TeamStudentManager.jsx'), 'utf8');
  assert.equal(managerSrc.includes('student.password'), false, 'Admin Portal must not display plaintext student.password');
  assert.equal(managerSrc.includes('auth.signUp'), false, 'TeamStudentManager must not use client-side auth.signUp');

  const apiFiles = fs.readdirSync(path.join(root, 'api')).filter((f) => f.endsWith('.js'));
  assert.equal(apiFiles.length, 12, 'Vercel API function count must remain strictly 12');

  const loginApiSrc = fs.readFileSync(path.join(root, 'api', 'submit-payment-utr.js'), 'utf8');
  assert.equal(
    loginApiSrc.includes('studentMatch?.password'),
    false,
    'Legacy plaintext students.password must never bypass Supabase Auth'
  );
});

test('8. Credential audit and recovery endpoints enforce strict server-side Admin authorization (401 without Bearer token)', async () => {
  const { default: handler } = await import('../api/issue-certificate.js');
  const makeMockRes = () => {
    const out = { statusCode: 200, body: null };
    return {
      out,
      setHeader() {},
      status(code) {
        out.statusCode = code;
        return this;
      },
      json(payload) {
        out.body = payload;
        return this;
      }
    };
  };

  const r1 = makeMockRes();
  await handler({ method: 'GET', headers: {}, query: { mode: 'student_credential_audit' } }, r1);
  assert.equal(r1.out.statusCode, 401);

  const r2 = makeMockRes();
  await handler(
    { method: 'POST', headers: {}, body: { action: 'student_credential_recovery', studentId: 'stu-1' } },
    r2
  );
  assert.equal(r2.out.statusCode, 401);
});
