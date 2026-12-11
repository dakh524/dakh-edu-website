import assert from 'node:assert/strict';
import { resolveInternNumberForSave } from '../api/download-offer-letter.js';

/**
 * In-memory Postgres-accurate simulator for registrations + students + unique index
 * ux_registrations_intern_number + approve_registration_and_enqueue_email RPC
 * (including advisory lock & atomic sequence allocation).
 */
function createMockRegistrationDb() {
  let seq = 1001;
  let lockChain = Promise.resolve();
  const registrations = new Map();
  const students = new Map();

  function assertUniqueConstraint(targetId, candidateInternNumber) {
    // Postgres UNIQUE allows multiple NULLs, but rejects duplicate non-null values (including '')
    if (candidateInternNumber === null || candidateInternNumber === undefined) return;
    for (const [id, row] of registrations.entries()) {
      if (id !== targetId && row.intern_number === candidateInternNumber) {
        const err = new Error('duplicate key value violates unique constraint "ux_registrations_intern_number"');
        err.code = '23505';
        throw err;
      }
    }
  }

  function insertPending(id, { full_name, email, domain = 'Web Development', intern_number = null }) {
    assertUniqueConstraint(id, intern_number);
    registrations.set(id, {
      id,
      full_name,
      email,
      domain,
      status: 'Pending',
      intern_number,
      start_date: '2026-12-01',
      end_date: '2026-12-30',
      internship_duration: '30 Days'
    });
    students.set(id, {
      id: `stu-${id}`,
      registration_id: id,
      full_name,
      email,
      intern_number,
      status: 'Pending'
    });
  }

  function editRegistration(id, overrides) {
    const reg = registrations.get(id);
    assert.ok(reg, `Registration ${id} should exist`);
    const resolvedInternNumber = resolveInternNumberForSave({
      existingInternNumber: reg.intern_number,
      existingStatus: reg.status,
      overrideInternNumber: overrides.internNumber
    });
    assertUniqueConstraint(id, resolvedInternNumber);
    reg.full_name = overrides.fullName ?? reg.full_name;
    reg.domain = overrides.domain ?? reg.domain;
    reg.intern_number = resolvedInternNumber;
    const stu = students.get(id);
    if (stu) {
      stu.full_name = reg.full_name;
      stu.intern_number = resolvedInternNumber;
    }
    return { ...reg };
  }

  async function approveRegistrationAtomic(id, { manualInternNumber = null } = {}) {
    // Serialize under simulated pg_advisory_xact_lock
    const run = async () => {
      const reg = registrations.get(id);
      assert.ok(reg, `Registration ${id} should exist`);

      // Idempotent if already Approved: preserve existing Intern ID
      if (reg.status === 'Approved') {
        return { already_approved: true, intern_number: reg.intern_number };
      }

      const cleanManual =
        typeof manualInternNumber === 'string' && manualInternNumber.trim()
          ? manualInternNumber.trim()
          : null;

      let assignedInternNumber;
      if (cleanManual) {
        assertUniqueConstraint(id, cleanManual);
        assignedInternNumber = cleanManual;
      } else if (reg.intern_number && reg.intern_number.trim()) {
        assertUniqueConstraint(id, reg.intern_number.trim());
        assignedInternNumber = reg.intern_number.trim();
      } else {
        // Atomic sequence allocation checking both registrations & students
        while (true) {
          const candidate = `DAKH/INTERN/2026/${String(seq++).padStart(4, '0')}`;
          const clash =
            [...registrations.values()].some((r) => r.intern_number === candidate) ||
            [...students.values()].some((s) => s.intern_number === candidate);
          if (!clash) {
            assignedInternNumber = candidate;
            break;
          }
        }
      }

      assertUniqueConstraint(id, assignedInternNumber);
      reg.status = 'Approved';
      reg.intern_number = assignedInternNumber;

      const stu = students.get(id);
      if (stu) {
        stu.status = 'Active';
        stu.intern_number = assignedInternNumber;
      }

      return { already_approved: false, intern_number: assignedInternNumber };
    };

    const next = lockChain.then(run, run);
    lockChain = next.catch(() => {});
    return next;
  }

  return { registrations, students, insertPending, editRegistration, approveRegistrationAtomic };
}

async function runTests() {
  console.log('\n[Test Suite] Intern Number Unique Constraint & Approval Workflows');

  // 1. Blank intern_number conversion for Pending students
  assert.equal(
    resolveInternNumberForSave({ existingInternNumber: null, existingStatus: 'Pending', overrideInternNumber: '' }),
    null
  );
  assert.equal(
    resolveInternNumberForSave({ existingInternNumber: '', existingStatus: 'Pending', overrideInternNumber: '   ' }),
    null
  );
  console.log('  PASS: 1. Blank/whitespace intern_number converts to NULL for Pending students');

  // 2. Preserve existing Intern ID when Approved student is edited with blank override
  assert.equal(
    resolveInternNumberForSave({
      existingInternNumber: 'DAKH/INTERN/2026/1001',
      existingStatus: 'Approved',
      overrideInternNumber: ''
    }),
    'DAKH/INTERN/2026/1001'
  );
  console.log('  PASS: 2. Editing an Approved student with blank internNumber preserves existing Intern ID');

  // 3. Multiple Pending students can be edited without an Intern ID (zero unique constraint collision)
  const db = createMockRegistrationDb();
  db.insertPending('reg-1', { full_name: 'Aarav Kumar', email: 'aarav@example.com' });
  db.insertPending('reg-2', { full_name: 'Diya Sharma', email: 'diya@example.com' });

  const edited1 = db.editRegistration('reg-1', { fullName: 'Aarav K', internNumber: '' });
  const edited2 = db.editRegistration('reg-2', { fullName: 'Diya S', internNumber: '   ' });
  assert.equal(edited1.intern_number, null);
  assert.equal(edited2.intern_number, null);
  console.log('  PASS: 3. Multiple Pending students edited with blank Intern ID store NULL without collision');

  // 4. Edit-before-approval workflow: edit Pending student -> approve directly -> auto-generates unique ID
  const approved1 = await db.approveRegistrationAtomic('reg-1', { manualInternNumber: null });
  assert.equal(approved1.already_approved, false);
  assert.match(approved1.intern_number, /^DAKH\/INTERN\/2026\/\d{4}$/);
  assert.equal(db.students.get('reg-1').intern_number, approved1.intern_number);
  console.log(`  PASS: 4. Edit-before-approval auto-generated unique ID (${approved1.intern_number}) & synced students`);

  // 5. Direct approval without editing details first
  db.insertPending('reg-3', { full_name: 'Rohan Verma', email: 'rohan@example.com' });
  const approved3 = await db.approveRegistrationAtomic('reg-3', { manualInternNumber: null });
  assert.equal(approved3.already_approved, false);
  assert.notEqual(approved3.intern_number, approved1.intern_number);
  console.log(`  PASS: 5. Direct approval without editing auto-generated unique ID (${approved3.intern_number})`);

  // 6. Existing unique constraint still blocks duplicate non-null Intern IDs
  assert.throws(
    () => db.editRegistration('reg-2', { internNumber: approved1.intern_number }),
    /ux_registrations_intern_number/
  );
  console.log('  PASS: 6. Existing unique constraint still blocks duplicate non-null Intern IDs');

  // 7. Simultaneous approvals generate strictly distinct Intern Numbers (zero duplicates)
  for (let i = 4; i <= 8; i++) {
    db.insertPending(`reg-${i}`, { full_name: `Concurrent Student ${i}`, email: `stu${i}@example.com` });
  }
  const concurrentResults = await Promise.all(
    ['reg-4', 'reg-5', 'reg-6', 'reg-7', 'reg-8'].map((id) =>
      db.approveRegistrationAtomic(id, { manualInternNumber: null })
    )
  );
  const generatedIds = concurrentResults.map((r) => r.intern_number);
  assert.equal(new Set(generatedIds).size, 5, 'All 5 simultaneous approvals must produce unique Intern IDs');
  console.log(`  PASS: 7. 5 simultaneous approvals produced 5 distinct IDs (${generatedIds[0]} .. ${generatedIds[4]})`);

  // 8. Re-approving an already approved student preserves their existing Intern ID
  const reapproved = await db.approveRegistrationAtomic('reg-1', { manualInternNumber: null });
  assert.equal(reapproved.already_approved, true);
  assert.equal(reapproved.intern_number, approved1.intern_number);
  console.log('  PASS: 8. Re-approving an approved student preserves their existing Intern ID');

  console.log('\n✅ All 8 Intern Number & Approval Workflow tests passed!\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
