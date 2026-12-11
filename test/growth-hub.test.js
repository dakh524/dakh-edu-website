import assert from 'node:assert/strict';
import {
  calculateCommissionSplit,
  computeWalletSummaryFromLedger,
  recordReferralAttribution,
  creditCommissionForApprovedRegistration,
  reverseCommissionForRegistration,
  requestPartnerWithdrawal,
  processPartnerWithdrawal,
  loadGrowthHubDashboard,
  requestCareerPromotion,
  reviewCareerPromotion,
  assignPartnerToManager,
  saveGrowthNetworkSettings,
  loadAdminPartnerDetails,
  recordExternalPartnerPayment,
  updatePartnerDesignationAdmin
} from '../api/_lib/growthHubEngine.js';
import {
  registerGrowthPartner,
  approveGrowthPartner,
  verifyGrowthPartnerSession
} from '../api/_lib/growthPartnerAuth.js';

function createGrowthHubMockDb() {
  let idSeq = 1;
  const state = {
    authUsers: new Map(),
    growth_partners: [],
    growth_campaigns: [
      {
        id: 'camp-1',
        name: 'DAKH Internship Program 2026',
        slug: 'dakh-internship-2026',
        program_fee: 399,
        direct_commission: 100,
        associate_commission: 70,
        team_commission: 30,
        status: 'Active',
        created_at: new Date().toISOString()
      }
    ],
    registrations: [],
    growth_referral_attributions: [],
    growth_wallet_ledger: [],
    growth_withdrawals: [],
    growth_referral_claims: [],
    growth_promotion_requests: [],
    growth_network_settings: [
      {
        id: 'default',
        min_referrals_for_partner: 5,
        min_referrals_for_manager: 25,
        min_active_associates_for_manager: 3,
        compensation_live_enabled: true
      }
    ],
    growth_audit_logs: [],
    students: [],
    team_members: []
  };

  function makeQuery(tableName) {
    const filters = [];
    let pendingInsert = null;
    let pendingUpsert = null;
    let upsertOpts = null;
    let pendingUpdate = null;
    let pendingDelete = false;

    const applyFilters = (rows) =>
      rows.filter((row) =>
        filters.every((f) => {
          if (f.op === 'eq') return row[f.col] === f.val;
          if (f.op === 'ilike') return String(row[f.col] || '').toLowerCase() === String(f.val || '').toLowerCase();
          if (f.op === 'in') return f.val.includes(row[f.col]);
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
      if (pendingDelete) {
        const toRemove = new Set(applyFilters(table).map((r) => r.id));
        state[tableName] = table.filter((r) => !toRemove.has(r.id));
        return { data: null, error: null };
      }
      if (pendingInsert) {
        const items = Array.isArray(pendingInsert) ? pendingInsert : [pendingInsert];
        const created = items.map((item) => {
          if (item.idempotency_key && table.some((r) => r.idempotency_key === item.idempotency_key)) {
            throw new Error('duplicate idempotency_key');
          }
          const row = { id: `${tableName}-${idSeq++}`, created_at: new Date().toISOString(), ...item };
          table.push(row);
          return row;
        });
        return { data: Array.isArray(pendingInsert) ? created : created[0], error: null };
      }
      if (pendingUpsert) {
        const items = Array.isArray(pendingUpsert) ? pendingUpsert : [pendingUpsert];
        const conflictCol = upsertOpts?.onConflict || 'id';
        const results = [];
        for (const item of items) {
          const idx = table.findIndex((r) => r[conflictCol] && r[conflictCol] === item[conflictCol]);
          if (idx >= 0) {
            if (!upsertOpts?.ignoreDuplicates) {
              table[idx] = { ...table[idx], ...item };
            }
            results.push(table[idx]);
          } else {
            const row = { id: `${tableName}-${idSeq++}`, created_at: new Date().toISOString(), ...item };
            table.push(row);
            results.push(row);
          }
        }
        return { data: Array.isArray(pendingUpsert) ? results : results[0], error: null };
      }
      if (pendingUpdate) {
        const matched = applyFilters(table);
        for (const r of matched) Object.assign(r, pendingUpdate);
        return { data: matched, error: null };
      }

      const matched = applyFilters(table).map((r) => {
        if (tableName === 'growth_referral_attributions') {
          const reg = state.registrations.find((x) => x.id === r.registration_id) || null;
          return { ...r, registrations: reg };
        }
        if (tableName === 'growth_promotion_requests') {
          const gp = state.growth_partners.find((x) => x.id === r.partner_id) || null;
          return { ...r, growth_partners: gp };
        }
        return r;
      });
      return { data: matched, error: null };
    };

    const q = {
      select() { return q; },
      eq(col, val) { filters.push({ op: 'eq', col, val }); return q; },
      ilike(col, val) { filters.push({ op: 'ilike', col, val }); return q; },
      in(col, val) { filters.push({ op: 'in', col, val }); return q; },
      or(expr) {
        const parts = expr.split(',').map((chunk) => {
          const [col, op, ...rest] = chunk.split('.');
          return { col, op, val: rest.join('.') };
        });
        filters.push({ op: 'or', parts });
        return q;
      },
      order() { return q; },
      limit() { return q; },
      insert(p) { pendingInsert = p; return q; },
      upsert(p, opts) { pendingUpsert = p; upsertOpts = opts; return q; },
      update(p) { pendingUpdate = p; return q; },
      delete() { pendingDelete = true; return q; },
      single() {
        const res = exec();
        return Promise.resolve({ data: Array.isArray(res.data) ? res.data[0] : res.data, error: res.error });
      },
      maybeSingle() {
        const res = exec();
        return Promise.resolve({ data: Array.isArray(res.data) ? res.data[0] || null : res.data, error: res.error });
      },
      then(resolve, reject) {
        try { resolve(exec()); } catch (err) { reject(err); }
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
        return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: 'Invalid JWT' } };
      },
      admin: {
        createUser: async ({ email, app_metadata = {}, user_metadata = {} }) => {
          const id = `auth-${idSeq++}`;
          const u = { id, email, app_metadata: { ...app_metadata }, user_metadata: { ...user_metadata }, created_at: new Date().toISOString() };
          state.authUsers.set(id, u);
          return { data: { user: u }, error: null };
        },
        listUsers: async () => ({ data: { users: Array.from(state.authUsers.values()) }, error: null }),
        getUserById: async (id) => {
          const u = state.authUsers.get(id);
          return u ? { data: { user: u }, error: null } : { data: null, error: { message: 'Not found' } };
        },
        updateUserById: async (id, patch) => {
          const u = state.authUsers.get(id);
          if (patch.app_metadata) u.app_metadata = { ...patch.app_metadata };
          if (patch.user_metadata) u.user_metadata = { ...patch.user_metadata };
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

console.log('\n[Test Suite] DAKH Growth Hub — Commissions, Associates, Ledger & Isolation');

const db = createGrowthHubMockDb();

await test('1. Commission split enforces ₹100 Direct, ₹70+₹30 Team, ₹100 cap, and ₹0 on free registrations', () => {
  const direct = calculateCommissionSplit({ referralType: 'direct', paidAmount: 399 });
  assert.equal(direct.eligible, true);
  assert.equal(direct.partnerAmount, 100);
  assert.equal(direct.associateAmount, 0);
  assert.equal(direct.dakhRetained, 299);

  const team = calculateCommissionSplit({ referralType: 'team', paidAmount: 399 });
  assert.equal(team.eligible, true);
  assert.equal(team.associateAmount, 70);
  assert.equal(team.partnerAmount, 30);
  assert.equal(team.totalCommission, 100);
  assert.equal(team.dakhRetained, 299);

  const freeReg = calculateCommissionSplit({ referralType: 'direct', paidAmount: 0 });
  assert.equal(freeReg.eligible, false);
  assert.equal(freeReg.totalCommission, 0);

  const capped = calculateCommissionSplit({
    referralType: 'team',
    paidAmount: 399,
    associateCommission: 90,
    teamCommission: 60
  });
  assert.equal(capped.totalCommission, 100, 'Combined team commission must never exceed ₹100');
});

let partnerAuthId, partnerDbId, partnerCode, teamInviteCode;
let assocAuthId, assocDbId, assocCode;

await test('2. Growth Partner registers, gets approved, invites Growth Associate (single-level only)', async () => {
  const regP = await registerGrowthPartner(
    { fullName: 'Arjun Partner', college: 'CEG', phone: '9000000001', email: 'arjun.gp@gmail.com', password: 'Password123!' },
    db
  );
  assert.equal(regP.ok, true);
  partnerAuthId = regP.partner.id;

  const appP = await approveGrowthPartner(partnerAuthId, 'ceo@dakhedusolutions.in', db);
  assert.equal(appP.ok, true);
  partnerCode = appP.partnerCode;
  teamInviteCode = appP.teamInviteCode;
  partnerDbId = db.state.growth_partners.find((p) => p.auth_id === partnerAuthId).id;

  // Invalid invite code rejected
  const badAssoc = await registerGrowthPartner(
    { fullName: 'Fake', college: 'X', phone: '9000000099', email: 'bad@gmail.com', password: 'Password123!', inviteCode: 'TEAM-INVALID' },
    db
  );
  assert.equal(badAssoc.ok, false);

  // Valid Growth Associate registration
  const regA = await registerGrowthPartner(
    { fullName: 'Priya Associate', college: 'SRM', phone: '9000000002', email: 'priya.ga@gmail.com', password: 'Password123!', inviteCode: teamInviteCode },
    db
  );
  assert.equal(regA.ok, true);
  assert.equal(regA.partner.role, 'growth_associate');
  assert.equal(regA.partner.teamInviteCode, null, 'Associates cannot create sub-teams');
  assocAuthId = regA.partner.id;

  const appA = await approveGrowthPartner(assocAuthId, 'ceo@dakhedusolutions.in', db);
  assert.equal(appA.ok, true);
  assocCode = appA.partnerCode;
  assocDbId = db.state.growth_partners.find((p) => p.auth_id === assocAuthId).id;
});

await test('3. Self-referral is blocked; Direct referral credits ₹100 once (duplicate-safe)', async () => {
  // Self-referral blocked
  const selfAttr = await recordReferralAttribution(
    { registrationId: 'reg-self', referralCode: partnerCode, studentEmail: 'arjun.gp@gmail.com', studentPhone: '9000000001' },
    db
  );
  assert.equal(selfAttr.attributed, false);
  assert.equal(selfAttr.reason, 'SELF_REFERRAL_BLOCKED');

  // Legit direct registration
  db.state.registrations.push({
    id: 'reg-direct-1',
    full_name: 'Student One',
    email: 'student1@gmail.com',
    phone: '9888888881',
    plan_price: '₹399',
    status: 'Approved',
    referral_code: partnerCode
  });

  const attr1 = await recordReferralAttribution(
    { registrationId: 'reg-direct-1', referralCode: partnerCode, studentEmail: 'student1@gmail.com', studentPhone: '9888888881' },
    db
  );
  assert.equal(attr1.attributed, true);
  assert.equal(attr1.referralType, 'direct');

  const credit1 = await creditCommissionForApprovedRegistration('reg-direct-1', 'ceo@dakhedusolutions.in', db);
  assert.equal(credit1.credited, true);
  assert.equal(credit1.partnerAmount, 100);

  // Duplicate credit attempt is safely blocked
  const dupCredit = await creditCommissionForApprovedRegistration('reg-direct-1', 'ceo@dakhedusolutions.in', db);
  assert.equal(dupCredit.credited, false);
  assert.equal(dupCredit.reason, 'ALREADY_CREDITED');
});

await test('4. Team referral splits ₹70 Associate + ₹30 Partner, and Refund Reversal reverses both cleanly', async () => {
  db.state.registrations.push({
    id: 'reg-team-1',
    full_name: 'Student Two',
    email: 'student2@gmail.com',
    phone: '9888888882',
    plan_price: '₹399',
    status: 'Approved',
    referral_code: assocCode
  });

  const attrT = await recordReferralAttribution(
    { registrationId: 'reg-team-1', referralCode: assocCode, studentEmail: 'student2@gmail.com', studentPhone: '9888888882' },
    db
  );
  assert.equal(attrT.attributed, true);
  assert.equal(attrT.referralType, 'team');

  const creditT = await creditCommissionForApprovedRegistration('reg-team-1', 'ceo@dakhedusolutions.in', db);
  assert.equal(creditT.credited, true);
  assert.equal(creditT.associateAmount, 70);
  assert.equal(creditT.partnerAmount, 30);

  // Verify balances before reversal: Partner = 100 + 30 = 130, Associate = 70
  const pWalletBefore = computeWalletSummaryFromLedger(
    db.state.growth_wallet_ledger.filter((l) => l.partner_id === partnerDbId),
    []
  );
  assert.equal(pWalletBefore.availableBalance, 130);
  assert.equal(pWalletBefore.directEarnings, 100);
  assert.equal(pWalletBefore.teamEarnings, 30);

  // Reverse team referral due to refund
  const rev = await reverseCommissionForRegistration('reg-team-1', 'Student refunded', 'ceo@dakhedusolutions.in', db);
  assert.equal(rev.ok, true);
  assert.equal(rev.reversedCount, 2);

  const pWalletAfter = computeWalletSummaryFromLedger(
    db.state.growth_wallet_ledger.filter((l) => l.partner_id === partnerDbId),
    []
  );
  assert.equal(pWalletAfter.availableBalance, 100);
  const aWalletAfter = computeWalletSummaryFromLedger(
    db.state.growth_wallet_ledger.filter((l) => l.partner_id === assocDbId),
    []
  );
  assert.equal(aWalletAfter.availableBalance, 0);
});

await test('5. Withdrawal reserves funds, Rejection refunds balance, Approval records UPI Ref', async () => {
  // Below minimum ₹100 rejected
  const lowW = await requestPartnerWithdrawal({ partnerDbId, amount: 50, upiId: 'arjun@okaxis', actorEmail: 'arjun.gp@gmail.com' }, db);
  assert.equal(lowW.ok, false);

  // Request ₹100 -> reserves funds immediately
  const reqW1 = await requestPartnerWithdrawal({ partnerDbId, amount: 100, upiId: 'arjun@okaxis', actorEmail: 'arjun.gp@gmail.com' }, db);
  assert.equal(reqW1.ok, true);

  // Duplicate withdrawal while reserved is blocked
  const dupW = await requestPartnerWithdrawal({ partnerDbId, amount: 100, upiId: 'arjun@okaxis', actorEmail: 'arjun.gp@gmail.com' }, db);
  assert.equal(dupW.ok, false);

  // Reject returns reserved ₹100 back to available balance
  const rejW = await processPartnerWithdrawal({ withdrawalId: reqW1.withdrawal.id, decision: 'Rejected', adminNote: 'Retry UPI', actorEmail: 'ceo@dakhedusolutions.in' }, db);
  assert.equal(rejW.ok, true);

  // Re-request & mark Paid with UPI reference
  const reqW2 = await requestPartnerWithdrawal({ partnerDbId, amount: 100, upiId: 'arjun@okhdfcbank', actorEmail: 'arjun.gp@gmail.com' }, db);
  assert.equal(reqW2.ok, true);
  const paidW = await processPartnerWithdrawal({ withdrawalId: reqW2.withdrawal.id, decision: 'Paid', upiReference: 'UPI4123456789', actorEmail: 'ceo@dakhedusolutions.in' }, db);
  assert.equal(paidW.ok, true);

  const finalWallet = computeWalletSummaryFromLedger(
    db.state.growth_wallet_ledger.filter((l) => l.partner_id === partnerDbId),
    db.state.growth_withdrawals.filter((w) => w.partner_id === partnerDbId)
  );
  assert.equal(finalWallet.availableBalance, 0);
  assert.equal(finalWallet.totalWithdrawn, 100);
});

await test('6. Role-based data isolation: Growth Associate cannot view Partner wallet, team list, or invite code', async () => {
  const assocSession = await verifyGrowthPartnerSession(assocAuthId, db);
  assert.equal(assocSession.authorized, true);
  const assocDash = await loadGrowthHubDashboard(assocSession.partner, db);

  assert.equal(assocDash.profile.role, 'growth_associate');
  assert.equal(assocDash.profile.teamInviteCode, null);
  assert.equal(assocDash.associates.length, 0);
  assert.equal(assocDash.wallet.directEarnings, 0);
  assert.equal(assocDash.wallet.totalWithdrawn, 0);
  assert.equal(assocDash.currentPartner?.partnerCode, partnerCode, 'Associate sees current partner name/code only');
});

await test('7. Associate -> Partner promotion updates SAME Auth account, detaches former partner (no future override), and preserves history', async () => {
  const authCountBefore = db.state.authUsers.size;

  const promoReq = await requestCareerPromotion(
    { partnerDbId: assocDbId, currentRole: 'growth_associate', statement: 'Ready to lead my own team', actorEmail: 'priya.ga@gmail.com' },
    db
  );
  assert.equal(promoReq.ok, true);

  const review = await reviewCareerPromotion(
    { requestId: promoReq.request.id, decision: 'Approved', actorEmail: 'ceo@dakhedusolutions.in' },
    db
  );
  assert.equal(review.ok, true);

  // Same Auth account updated — zero duplicate Auth accounts
  assert.equal(db.state.authUsers.size, authCountBefore);
  const promotedUser = db.state.authUsers.get(assocAuthId);
  assert.equal(promotedUser.app_metadata.role, 'growth_partner');

  const promotedDb = db.state.growth_partners.find((p) => p.id === assocDbId);
  assert.equal(promotedDb.role, 'growth_partner');
  assert.equal(promotedDb.parent_partner_id, null, 'Must detach from former partner on promotion');
  assert.ok(promotedDb.team_invite_code, 'Must receive own team invite code');

  // Future sale by newly promoted Partner pays ₹100 Direct to them and ₹0 to former Partner!
  db.state.registrations.push({
    id: 'reg-after-promo',
    full_name: 'Student Three',
    email: 'student3@gmail.com',
    phone: '9888888883',
    plan_price: '₹399',
    status: 'Approved',
    referral_code: assocCode
  });

  const attrPost = await recordReferralAttribution(
    { registrationId: 'reg-after-promo', referralCode: assocCode, studentEmail: 'student3@gmail.com', studentPhone: '9888888883' },
    db
  );
  assert.equal(attrPost.attributed, true);
  assert.equal(attrPost.referralType, 'direct', 'Promoted partner sales must be direct, not team');
  assert.equal(attrPost.partnerId, assocDbId);

  const creditPost = await creditCommissionForApprovedRegistration('reg-after-promo', 'ceo@dakhedusolutions.in', db);
  assert.equal(creditPost.credited, true);
  assert.equal(creditPost.partnerAmount, 100);
  assert.equal(creditPost.associateAmount, 0);
});

await test('8. Partner -> Growth Manager promotion, team assignment, and read-only Manager oversight (zero multi-level commission)', async () => {
  const mgrReq = await requestCareerPromotion(
    { partnerDbId: partnerDbId, currentRole: 'growth_partner', statement: 'Leading multiple teams', actorEmail: 'arjun.gp@gmail.com' },
    db
  );
  assert.equal(mgrReq.ok, true);

  const mgrApprove = await reviewCareerPromotion(
    { requestId: mgrReq.request.id, decision: 'Approved', actorEmail: 'ceo@dakhedusolutions.in' },
    db
  );
  assert.equal(mgrApprove.ok, true);

  // Assign Priya (now Growth Partner) under Arjun (now Growth Manager)
  const assignRes = await assignPartnerToManager(
    { partnerDbId: assocDbId, managerDbId: partnerDbId, actorEmail: 'ceo@dakhedusolutions.in' },
    db
  );
  assert.equal(assignRes.ok, true);

  const mgrSession = await verifyGrowthPartnerSession(partnerAuthId, db);
  assert.equal(mgrSession.authorized, true);
  assert.equal(mgrSession.partner.role, 'growth_manager');

  const mgrDash = await loadGrowthHubDashboard(mgrSession.partner, db);
  assert.ok(mgrDash.managerOverview, 'Manager dashboard must include managerOverview');
  assert.equal(mgrDash.managerOverview.totalAssignedPartners, 1);
  assert.equal(mgrDash.managerOverview.totalVerifiedRegistrations, 1);

  // Configurable network settings update
  const setRes = await saveGrowthNetworkSettings(
    { minReferralsForPartner: 8, minReferralsForManager: 30, minActiveAssociatesForManager: 4, compensationLiveEnabled: true },
    'ceo@dakhedusolutions.in',
    db
  );
  assert.equal(setRes.ok, true);
  assert.equal(setRes.settings.min_referrals_for_partner, 8);
});

await test('9. Individual Partner Details, Record Payment (reconcile + direct + guards), and Designation Update', async () => {
  // Credit ₹100 more to assocDbId (now an approved partner) so they have ₹200 available
  db.state.growth_wallet_ledger.push({
    id: 'led-bonus-test',
    partner_id: assocDbId,
    entry_type: 'DIRECT_COMMISSION',
    amount: 100,
    idempotency_key: 'direct_test_credit_2',
    note: 'Verified referral commission',
    created_at: new Date().toISOString()
  });

  // Load individual partner details
  const detailBefore = await loadAdminPartnerDetails(assocAuthId, db);
  assert.equal(detailBefore.ok, true);
  assert.equal(detailBefore.partner.email, 'priya.ga@gmail.com');
  assert.equal(detailBefore.earnings.availableBalance, 200);

  // Guard 1: Minimum ₹100 policy
  const tooSmall = await recordExternalPartnerPayment(
    { partnerId: assocDbId, amount: 50, paymentMethod: 'UPI', utr: 'UTRSMALL001', actorEmail: 'ceo@dakhedusolutions.in' },
    db
  );
  assert.equal(tooSmall.ok, false);
  assert.equal(tooSmall.statusCode, 400);

  // Guard 2: Exceeding available balance blocked (no negative wallet)
  const overdraw = await recordExternalPartnerPayment(
    { partnerId: assocDbId, amount: 500, paymentMethod: 'UPI', utr: 'UTROVER001', actorEmail: 'ceo@dakhedusolutions.in' },
    db
  );
  assert.equal(overdraw.ok, false);
  assert.equal(overdraw.code, 'INSUFFICIENT_BALANCE');

  // Case A: Partner requests ₹100 withdrawal -> Admin records Bank Transfer payment -> reconciles withdrawal cleanly
  const wReq = await requestPartnerWithdrawal(
    { partnerDbId: assocDbId, amount: 100, upiId: 'priya@okicici', actorEmail: 'priya.ga@gmail.com' },
    db
  );
  assert.equal(wReq.ok, true);

  const recReconciled = await recordExternalPartnerPayment(
    {
      partnerId: assocDbId,
      amount: 100,
      paymentMethod: 'Bank Transfer',
      utr: 'IMPS987654321',
      paymentDate: '2026-12-11T10:00:00Z',
      proofUrl: 'https://drive.google.com/file/d/proof1',
      adminNote: 'Weekly payout settled',
      withdrawalId: wReq.withdrawal.id,
      actorEmail: 'ceo@dakhedusolutions.in'
    },
    db
  );
  assert.equal(recReconciled.ok, true);
  assert.equal(recReconciled.reconciled, true);
  assert.equal(recReconciled.wallet.availableBalance, 100);
  assert.equal(recReconciled.wallet.reservedWithdrawalAmount, 0);
  assert.equal(recReconciled.wallet.totalWithdrawn, 100);

  // Guard 3: Duplicate UTR rejected with 409
  const dupPay = await recordExternalPartnerPayment(
    { partnerId: assocDbId, amount: 100, paymentMethod: 'UPI', utr: 'IMPS987654321', actorEmail: 'ceo@dakhedusolutions.in' },
    db
  );
  assert.equal(dupPay.ok, false);
  assert.equal(dupPay.statusCode, 409);
  assert.equal(dupPay.code, 'DUPLICATE_TRANSACTION');

  // Case B: Direct external UPI payout of remaining ₹100 -> availableBalance becomes ₹0, totalWithdrawn becomes ₹200
  const recDirect = await recordExternalPartnerPayment(
    {
      partnerId: assocDbId,
      amount: 100,
      paymentMethod: 'UPI',
      utr: 'UPI4455667788',
      adminNote: 'Direct settlement',
      actorEmail: 'ceo@dakhedusolutions.in'
    },
    db
  );
  assert.equal(recDirect.ok, true);
  assert.equal(recDirect.reconciled, false);
  assert.equal(recDirect.wallet.availableBalance, 0);
  assert.equal(recDirect.wallet.totalWithdrawn, 200);

  // Verify payments appear in partner's own dashboard + immutable audit log exists
  const partnerSession = await verifyGrowthPartnerSession(assocAuthId, db);
  const partnerDash = await loadGrowthHubDashboard(partnerSession.partner, db);
  assert.equal(partnerDash.withdrawals.length, 2);
  assert.equal(partnerDash.withdrawals.some((w) => w.upi_reference === 'IMPS987654321' && w.paymentMethod === 'Bank Transfer'), true);
  assert.equal(partnerDash.withdrawals.some((w) => w.upi_reference === 'UPI4455667788' && w.paymentMethod === 'UPI'), true);

  const detailAfter = await loadAdminPartnerDetails(assocAuthId, db);
  assert.equal(detailAfter.paymentHistory.length, 2);
  assert.equal(detailAfter.auditLogs.some((a) => a.action === 'EXTERNAL_PAYMENT_RECORDED'), true);

  // Admin Designation Update preserves history
  const desigRes = await updatePartnerDesignationAdmin(
    { partnerAuthId: assocAuthId, targetRole: 'growth_manager', actorEmail: 'ceo@dakhedusolutions.in' },
    db
  );
  assert.equal(desigRes.ok, true);
  assert.equal(desigRes.role, 'growth_manager');
});

console.log(`\n✅ All ${passed} Growth Network & Hub end-to-end tests passed!\n`);
