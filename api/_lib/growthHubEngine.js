import { supabaseAdmin } from './supabaseServer.js';
import {
  PARTNER_STATUS,
  WORKSPACE_ROLES,
  syncPartnerTableRow,
  generateShortCode,
  listGrowthPartners
} from './growthPartnerAuth.js';
import { getOrAutoIssueAchievementCertificate } from './growthAchievementService.js';

export const DEFAULT_COMMISSION_RULES = Object.freeze({
  programFee: 399,
  directCommission: 100,
  associateCommission: 70,
  teamCommission: 30,
  maxTotalCommission: 100,
  minWithdrawal: 100
});

function toNumber(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function parsePriceAmount(raw) {
  if (typeof raw === 'number') return raw;
  const cleaned = String(raw || '').replace(/[^\d.]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '').slice(-10);
}

/**
 * Pure ledger wallet calculator — single source of truth for balances.
 * Never relies on an editable balance column.
 */
export function computeWalletSummaryFromLedger(ledgerRows = [], withdrawalRows = []) {
  let directEarnings = 0;
  let teamEarnings = 0;
  let associateEarnings = 0;
  let reversals = 0;
  let netLedgerBalance = 0;

  for (const row of ledgerRows || []) {
    const amt = toNumber(row.amount, 0);
    netLedgerBalance += amt;
    switch (row.entry_type) {
      case 'DIRECT_COMMISSION':
        directEarnings += amt;
        break;
      case 'TEAM_COMMISSION':
        teamEarnings += amt;
        break;
      case 'ASSOCIATE_COMMISSION':
        associateEarnings += amt;
        break;
      case 'COMMISSION_REVERSAL':
        reversals += Math.abs(amt);
        break;
      default:
        break;
    }
  }

  let reservedWithdrawalAmount = 0;
  let totalWithdrawn = 0;
  for (const w of withdrawalRows || []) {
    const amt = toNumber(w.amount, 0);
    if (w.status === 'Pending') reservedWithdrawalAmount += amt;
    if (w.status === 'Paid') totalWithdrawn += amt;
  }

  const grossLifetime = directEarnings + teamEarnings + associateEarnings;
  const lifetimeEarnings = Math.max(0, grossLifetime - reversals);
  const availableBalance = Math.max(0, netLedgerBalance);

  return {
    availableBalance: Number(availableBalance.toFixed(2)),
    reservedWithdrawalAmount: Number(reservedWithdrawalAmount.toFixed(2)),
    lifetimeEarnings: Number(lifetimeEarnings.toFixed(2)),
    directEarnings: Number(directEarnings.toFixed(2)),
    teamEarnings: Number(teamEarnings.toFixed(2)),
    associateEarnings: Number(associateEarnings.toFixed(2)),
    reversals: Number(reversals.toFixed(2)),
    totalWithdrawn: Number(totalWithdrawn.toFixed(2))
  };
}

/**
 * Pure commission split calculator enforcing the ₹100 hard cap on ₹399 internships.
 */
export function calculateCommissionSplit({
  referralType,
  paidAmount,
  programFee = DEFAULT_COMMISSION_RULES.programFee,
  directCommission = DEFAULT_COMMISSION_RULES.directCommission,
  associateCommission = DEFAULT_COMMISSION_RULES.associateCommission,
  teamCommission = DEFAULT_COMMISSION_RULES.teamCommission
}) {
  const paid = toNumber(paidAmount, 0);
  const fee = toNumber(programFee, DEFAULT_COMMISSION_RULES.programFee);

  // Must be a paid registration meeting the eligible program fee (₹399)
  if (paid <= 0 || (fee > 0 && paid < fee)) {
    return {
      eligible: false,
      reason: 'INELIGIBLE_AMOUNT',
      partnerAmount: 0,
      associateAmount: 0,
      totalCommission: 0,
      dakhRetained: paid
    };
  }

  if (referralType === 'direct') {
    const partnerAmount = Math.min(DEFAULT_COMMISSION_RULES.maxTotalCommission, Math.max(0, toNumber(directCommission, 100)));
    return {
      eligible: partnerAmount > 0,
      reason: 'DIRECT_ELIGIBLE',
      partnerAmount,
      associateAmount: 0,
      totalCommission: partnerAmount,
      dakhRetained: Math.max(0, paid - partnerAmount)
    };
  }

  if (referralType === 'team') {
    let assocAmt = Math.max(0, toNumber(associateCommission, 70));
    let teamAmt = Math.max(0, toNumber(teamCommission, 30));
    if (assocAmt + teamAmt > DEFAULT_COMMISSION_RULES.maxTotalCommission) {
      // Strictly cap combined payout at ₹100
      const ratio = DEFAULT_COMMISSION_RULES.maxTotalCommission / (assocAmt + teamAmt);
      assocAmt = Math.floor(assocAmt * ratio);
      teamAmt = DEFAULT_COMMISSION_RULES.maxTotalCommission - assocAmt;
    }
    return {
      eligible: assocAmt + teamAmt > 0,
      reason: 'TEAM_ELIGIBLE',
      partnerAmount: teamAmt,
      associateAmount: assocAmt,
      totalCommission: assocAmt + teamAmt,
      dakhRetained: Math.max(0, paid - (assocAmt + teamAmt))
    };
  }

  return {
    eligible: false,
    reason: 'UNKNOWN_REFERRAL_TYPE',
    partnerAmount: 0,
    associateAmount: 0,
    totalCommission: 0,
    dakhRetained: paid
  };
}

/**
 * Ensures the authenticated Partner/Associate has a persisted row in public.growth_partners
 * (needed for ledger FK references). Returns the DB row or null if migration isn't run yet.
 */
export async function ensurePartnerDbRow(verifiedPartner, client = supabaseAdmin) {
  if (!verifiedPartner?.id) return null;
  try {
    const { data: existing } = await client
      .from('growth_partners')
      .select('*')
      .or(`auth_id.eq.${verifiedPartner.id},email.ilike.${verifiedPartner.email}`)
      .maybeSingle();

    if (existing) {
      // Backfill partner_code / team_invite_code if missing
      const patch = {};
      if (!existing.partner_code) {
        patch.partner_code = verifiedPartner.partnerCode || generateShortCode(existing.role === WORKSPACE_ROLES.ASSOCIATE ? 'DKGA' : 'DKGP');
        patch.referral_code = patch.partner_code;
      }
      if (existing.role === WORKSPACE_ROLES.PARTNER && !existing.team_invite_code) {
        patch.team_invite_code = verifiedPartner.teamInviteCode || generateShortCode('TEAM');
      }
      if (Object.keys(patch).length > 0) {
        const { data: updated } = await client
          .from('growth_partners')
          .update({ ...patch, updated_at: new Date().toISOString() })
          .eq('id', existing.id)
          .select('*')
          .maybeSingle();
        return updated || { ...existing, ...patch };
      }
      return existing;
    }

    const nowIso = new Date().toISOString();
    return await syncPartnerTableRow(client, {
      auth_id: verifiedPartner.id,
      full_name: verifiedPartner.fullName || verifiedPartner.email,
      college: verifiedPartner.college || '—',
      phone: verifiedPartner.phone || '—',
      email: verifiedPartner.email,
      role: verifiedPartner.role || WORKSPACE_ROLES.PARTNER,
      status: verifiedPartner.status || PARTNER_STATUS.APPROVED,
      partner_code: verifiedPartner.partnerCode,
      referral_code: verifiedPartner.partnerCode,
      team_invite_code: verifiedPartner.role === WORKSPACE_ROLES.PARTNER ? verifiedPartner.teamInviteCode : null,
      parent_partner_id: verifiedPartner.parentPartnerId || null,
      created_at: nowIso,
      updated_at: nowIso
    });
  } catch {
    return null;
  }
}

export async function logGrowthAudit(client, { actorEmail, action, targetType, targetId = null, details = {} }) {
  try {
    await client.from('growth_audit_logs').insert({
      actor_email: actorEmail || 'system',
      action,
      target_type: targetType,
      target_id: targetId ? String(targetId) : null,
      details
    });
  } catch {
    // Non-fatal if audit table not yet migrated
  }
}

/**
 * Captures and validates a referral attribution BEFORE payment (during create_registration).
 * Blocks self-referrals (matching email or 10-digit phone).
 * Snapshots active campaign commission rates so future campaign changes never alter past attributions.
 */
export async function recordReferralAttribution(
  { registrationId, referralCode, studentEmail, studentPhone },
  client = supabaseAdmin
) {
  const cleanCode = String(referralCode || '').trim().toUpperCase();
  if (!registrationId || !cleanCode) {
    return { attributed: false, reason: 'NO_REFERRAL_CODE' };
  }

  try {
    const { data: referrer } = await client
      .from('growth_partners')
      .select('*')
      .or(`partner_code.eq.${cleanCode},referral_code.eq.${cleanCode}`)
      .eq('status', PARTNER_STATUS.APPROVED)
      .maybeSingle();

    if (!referrer) {
      return { attributed: false, reason: 'REFERRER_NOT_FOUND_OR_INACTIVE' };
    }

    const cleanStudentEmail = String(studentEmail || '').trim().toLowerCase();
    const cleanStudentPhone = normalizePhone(studentPhone);
    const refEmail = String(referrer.email || '').trim().toLowerCase();
    const refPhone = normalizePhone(referrer.phone);

    // Prevent self-referral
    if (
      (cleanStudentEmail && refEmail && cleanStudentEmail === refEmail) ||
      (cleanStudentPhone && refPhone && cleanStudentPhone === refPhone)
    ) {
      return { attributed: false, reason: 'SELF_REFERRAL_BLOCKED' };
    }

    let referralType = 'direct';
    let partnerId = referrer.id;
    let associateId = null;

    // Growth Managers do NOT receive automatic multi-level referral overrides;
    // if a Manager directly refers a student using their own personal code, treat as direct ₹100 (never multi-level).
    if (referrer.role === WORKSPACE_ROLES.ASSOCIATE) {
      referralType = 'team';
      associateId = referrer.id;
      partnerId = referrer.parent_partner_id || null;

      // Also block self-referral against the parent Growth Partner
      if (partnerId) {
        const { data: parentRow } = await client
          .from('growth_partners')
          .select('email, phone')
          .eq('id', partnerId)
          .maybeSingle();
        if (parentRow) {
          const pEmail = String(parentRow.email || '').trim().toLowerCase();
          const pPhone = normalizePhone(parentRow.phone);
          if (
            (cleanStudentEmail && pEmail && cleanStudentEmail === pEmail) ||
            (cleanStudentPhone && pPhone && cleanStudentPhone === pPhone)
          ) {
            return { attributed: false, reason: 'SELF_REFERRAL_PARENT_BLOCKED' };
          }
        }
      }
    }

    // Load active campaign rates to snapshot at registration time
    const { data: campaign } = await client
      .from('growth_campaigns')
      .select('*')
      .eq('status', 'Active')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    const payload = {
      registration_id: registrationId,
      referral_code: cleanCode,
      referral_type: referralType,
      partner_id: partnerId,
      associate_id: associateId,
      campaign_id: campaign?.id || null,
      program_fee: toNumber(campaign?.program_fee, DEFAULT_COMMISSION_RULES.programFee),
      direct_commission: toNumber(campaign?.direct_commission, DEFAULT_COMMISSION_RULES.directCommission),
      associate_commission: toNumber(campaign?.associate_commission, DEFAULT_COMMISSION_RULES.associateCommission),
      team_commission: toNumber(campaign?.team_commission, DEFAULT_COMMISSION_RULES.teamCommission),
      status: 'Pending'
    };

    const { error } = await client
      .from('growth_referral_attributions')
      .upsert(payload, { onConflict: 'registration_id', ignoreDuplicates: true });

    if (error) {
      return { attributed: false, reason: 'DB_ERROR', error: error.message };
    }

    return {
      attributed: true,
      referralType,
      partnerId,
      associateId,
      referralCode: cleanCode
    };
  } catch (err) {
    // Non-fatal if Growth Hub migration tables haven't been run yet
    return { attributed: false, reason: 'MIGRATION_PENDING', error: err.message };
  }
}

/**
 * Atomically & idempotently credits verified commission after Admin approves a paid registration.
 * Uses unique idempotency_key on growth_wallet_ledger to prevent duplicate credits.
 */
export async function creditCommissionForApprovedRegistration(
  registrationId,
  actorEmail = 'admin',
  client = supabaseAdmin
) {
  if (!registrationId) return { credited: false, reason: 'MISSING_REGISTRATION_ID' };

  try {
    const { data: reg } = await client
      .from('registrations')
      .select('id, full_name, email, phone, plan_price, status, payment_completed, referral_code')
      .eq('id', registrationId)
      .maybeSingle();

    if (!reg || reg.status !== 'Approved') {
      return { credited: false, reason: 'REGISTRATION_NOT_APPROVED' };
    }

    // Look up existing attribution, or lazily create if referral_code was present on registration
    let { data: attr } = await client
      .from('growth_referral_attributions')
      .select('*')
      .eq('registration_id', registrationId)
      .maybeSingle();

    if (!attr && reg.referral_code) {
      const rec = await recordReferralAttribution(
        {
          registrationId: reg.id,
          referralCode: reg.referral_code,
          studentEmail: reg.email,
          studentPhone: reg.phone
        },
        client
      );
      if (rec.attributed) {
        const refreshed = await client
          .from('growth_referral_attributions')
          .select('*')
          .eq('registration_id', registrationId)
          .maybeSingle();
        attr = refreshed.data;
      }
    }

    if (!attr) return { credited: false, reason: 'NO_ATTRIBUTION' };
    if (attr.status === 'Credited') return { credited: false, reason: 'ALREADY_CREDITED' };
    if (attr.status === 'Reversed' || attr.status === 'Rejected') {
      return { credited: false, reason: `ATTRIBUTION_${attr.status.toUpperCase()}` };
    }

    const paidAmount = parsePriceAmount(reg.plan_price);
    const split = calculateCommissionSplit({
      referralType: attr.referral_type,
      paidAmount,
      programFee: attr.program_fee,
      directCommission: attr.direct_commission,
      associateCommission: attr.associate_commission,
      teamCommission: attr.team_commission
    });

    if (!split.eligible) {
      return { credited: false, reason: split.reason, paidAmount };
    }

    const entries = [];
    if (attr.referral_type === 'direct' && attr.partner_id && split.partnerAmount > 0) {
      entries.push({
        partner_id: attr.partner_id,
        entry_type: 'DIRECT_COMMISSION',
        amount: split.partnerAmount,
        registration_id: reg.id,
        idempotency_key: `commission:${reg.id}:${attr.partner_id}:DIRECT_COMMISSION`,
        note: `Direct referral commission for ${reg.full_name} (${attr.referral_code})`,
        created_by: actorEmail
      });
    } else if (attr.referral_type === 'team') {
      if (attr.associate_id && split.associateAmount > 0) {
        entries.push({
          partner_id: attr.associate_id,
          entry_type: 'ASSOCIATE_COMMISSION',
          amount: split.associateAmount,
          registration_id: reg.id,
          idempotency_key: `commission:${reg.id}:${attr.associate_id}:ASSOCIATE_COMMISSION`,
          note: `Associate referral commission for ${reg.full_name} (${attr.referral_code})`,
          created_by: actorEmail
        });
      }
      if (attr.partner_id && split.partnerAmount > 0) {
        entries.push({
          partner_id: attr.partner_id,
          entry_type: 'TEAM_COMMISSION',
          amount: split.partnerAmount,
          registration_id: reg.id,
          idempotency_key: `commission:${reg.id}:${attr.partner_id}:TEAM_COMMISSION`,
          note: `Team override commission from associate referral ${reg.full_name} (${attr.referral_code})`,
          created_by: actorEmail
        });
      }
    }

    if (entries.length === 0) {
      return { credited: false, reason: 'NO_VALID_RECIPIENTS' };
    }

    // Idempotent insert: ON CONFLICT (idempotency_key) DO NOTHING prevents duplicate credits
    const { error: ledgerErr } = await client
      .from('growth_wallet_ledger')
      .upsert(entries, { onConflict: 'idempotency_key', ignoreDuplicates: true });

    if (ledgerErr) {
      return { credited: false, reason: 'LEDGER_ERROR', error: ledgerErr.message };
    }

    await client
      .from('growth_referral_attributions')
      .update({ status: 'Credited', credited_at: new Date().toISOString() })
      .eq('id', attr.id);

    await logGrowthAudit(client, {
      actorEmail,
      action: 'COMMISSION_CREDITED',
      targetType: 'registration',
      targetId: reg.id,
      details: {
        referralType: attr.referral_type,
        referralCode: attr.referral_code,
        partnerAmount: split.partnerAmount,
        associateAmount: split.associateAmount,
        totalCommission: split.totalCommission
      }
    });

    return {
      credited: true,
      referralType: attr.referral_type,
      partnerAmount: split.partnerAmount,
      associateAmount: split.associateAmount,
      totalCommission: split.totalCommission
    };
  } catch (err) {
    return { credited: false, reason: 'MIGRATION_PENDING', error: err.message };
  }
}

/**
 * Auditable commission reversal for refunded or cancelled registrations.
 */
export async function reverseCommissionForRegistration(
  registrationId,
  reason = 'Registration refunded or cancelled',
  actorEmail = 'admin',
  client = supabaseAdmin
) {
  if (!registrationId) return { ok: false, statusCode: 400, error: 'Missing registrationId.' };

  const { data: attr } = await client
    .from('growth_referral_attributions')
    .select('*')
    .eq('registration_id', registrationId)
    .maybeSingle();

  if (!attr) return { ok: false, statusCode: 404, error: 'No referral attribution found for this registration.' };
  if (attr.status === 'Reversed') return { ok: false, statusCode: 400, error: 'Commission was already reversed.' };

  const { data: creditRows } = await client
    .from('growth_wallet_ledger')
    .select('*')
    .eq('registration_id', registrationId)
    .in('entry_type', ['DIRECT_COMMISSION', 'TEAM_COMMISSION', 'ASSOCIATE_COMMISSION']);

  const reversals = (creditRows || []).map((row) => ({
    partner_id: row.partner_id,
    entry_type: 'COMMISSION_REVERSAL',
    amount: -Math.abs(toNumber(row.amount, 0)),
    registration_id: registrationId,
    idempotency_key: `reversal:${registrationId}:${row.partner_id}:${row.entry_type}`,
    note: `Reversal (${reason})`,
    created_by: actorEmail
  }));

  if (reversals.length > 0) {
    const { error: revErr } = await client
      .from('growth_wallet_ledger')
      .upsert(reversals, { onConflict: 'idempotency_key', ignoreDuplicates: true });
    if (revErr) return { ok: false, statusCode: 500, error: revErr.message };
  }

  await client
    .from('growth_referral_attributions')
    .update({
      status: 'Reversed',
      reversed_at: new Date().toISOString(),
      reversal_reason: reason
    })
    .eq('id', attr.id);

  await logGrowthAudit(client, {
    actorEmail,
    action: 'COMMISSION_REVERSED',
    targetType: 'registration',
    targetId: registrationId,
    details: { reason, reversedEntriesCount: reversals.length }
  });

  return {
    ok: true,
    statusCode: 200,
    reversedCount: reversals.length,
    message: `Reversed ${reversals.length} commission ledger entry(ies) for registration.`
  };
}

/**
 * Creates a withdrawal request (min ₹100) and atomically reserves funds in ledger.
 */
export async function requestPartnerWithdrawal(
  { partnerDbId, amount, upiId, actorEmail },
  client = supabaseAdmin
) {
  const numAmount = toNumber(amount, 0);
  const cleanUpi = String(upiId || '').trim();

  if (!partnerDbId) return { ok: false, statusCode: 400, error: 'Partner profile not initialized. Please run Growth Hub SQL migration.' };
  if (numAmount < DEFAULT_COMMISSION_RULES.minWithdrawal) {
    return { ok: false, statusCode: 400, error: `Minimum withdrawal amount is ₹${DEFAULT_COMMISSION_RULES.minWithdrawal}.` };
  }
  if (!cleanUpi || !/^[\w.\-_]{2,}@[a-zA-Z]{2,}$/.test(cleanUpi)) {
    return { ok: false, statusCode: 400, error: 'Please enter a valid UPI ID (e.g. yourname@okaxis).' };
  }

  // Recompute authoritative available balance directly from ledger
  const [{ data: ledgerRows }, { data: withdrawalRows }] = await Promise.all([
    client.from('growth_wallet_ledger').select('*').eq('partner_id', partnerDbId),
    client.from('growth_withdrawals').select('*').eq('partner_id', partnerDbId)
  ]);

  const summary = computeWalletSummaryFromLedger(ledgerRows, withdrawalRows);
  if (numAmount > summary.availableBalance) {
    return {
      ok: false,
      statusCode: 400,
      error: `Insufficient available balance (₹${summary.availableBalance}).`
    };
  }

  const { data: created, error: wErr } = await client
    .from('growth_withdrawals')
    .insert({
      partner_id: partnerDbId,
      amount: numAmount,
      upi_id: cleanUpi,
      status: 'Pending'
    })
    .select('*')
    .single();

  if (wErr || !created) {
    return { ok: false, statusCode: 500, error: wErr?.message || 'Failed to create withdrawal request.' };
  }

  // Reserve funds immediately in immutable ledger
  const { error: resErr } = await client.from('growth_wallet_ledger').insert({
    partner_id: partnerDbId,
    entry_type: 'WITHDRAWAL_RESERVE',
    amount: -numAmount,
    withdrawal_id: created.id,
    idempotency_key: `withdraw_reserve:${created.id}`,
    note: `Withdrawal requested to ${cleanUpi} (Pending admin approval)`,
    created_by: actorEmail
  });

  if (resErr) {
    // Rollback withdrawal row if ledger reserve failed
    await client.from('growth_withdrawals').delete().eq('id', created.id);
    return { ok: false, statusCode: 500, error: 'Could not reserve withdrawal funds in ledger.' };
  }

  // Save latest UPI ID on partner profile for convenience
  await client.from('growth_partners').update({ upi_id: cleanUpi }).eq('id', partnerDbId);

  await logGrowthAudit(client, {
    actorEmail,
    action: 'WITHDRAWAL_REQUESTED',
    targetType: 'withdrawal',
    targetId: created.id,
    details: { amount: numAmount, upiId: cleanUpi }
  });

  return {
    ok: true,
    statusCode: 200,
    withdrawal: created,
    message: `Withdrawal request for ₹${numAmount} submitted and funds reserved for weekly UPI payout.`
  };
}

/**
 * Admin-only: Process a Pending withdrawal request (Paid with UPI reference OR Rejected with full refund).
 */
export async function processPartnerWithdrawal(
  { withdrawalId, decision, upiReference = '', adminNote = '', actorEmail = 'admin' },
  client = supabaseAdmin
) {
  if (!withdrawalId) return { ok: false, statusCode: 400, error: 'Missing withdrawalId.' };
  if (decision !== 'Paid' && decision !== 'Rejected') {
    return { ok: false, statusCode: 400, error: 'Decision must be Paid or Rejected.' };
  }

  const { data: w } = await client
    .from('growth_withdrawals')
    .select('*')
    .eq('id', withdrawalId)
    .maybeSingle();

  if (!w) return { ok: false, statusCode: 404, error: 'Withdrawal request not found.' };
  if (w.status !== 'Pending') {
    return { ok: false, statusCode: 400, error: `Withdrawal is already ${w.status}.` };
  }

  const cleanRef = String(upiReference || '').trim();
  if (decision === 'Paid' && !cleanRef) {
    return { ok: false, statusCode: 400, error: 'Please enter the UPI transaction reference number before marking Paid.' };
  }

  const nowIso = new Date().toISOString();
  const { error: updErr } = await client
    .from('growth_withdrawals')
    .update({
      status: decision,
      upi_reference: decision === 'Paid' ? cleanRef : null,
      admin_note: String(adminNote || '').trim() || null,
      processed_by: actorEmail,
      processed_at: nowIso
    })
    .eq('id', withdrawalId);

  if (updErr) return { ok: false, statusCode: 500, error: updErr.message };

  if (decision === 'Rejected') {
    // Return reserved funds back to partner's available balance
    await client.from('growth_wallet_ledger').upsert(
      {
        partner_id: w.partner_id,
        entry_type: 'WITHDRAWAL_RELEASE',
        amount: Math.abs(toNumber(w.amount, 0)),
        withdrawal_id: w.id,
        idempotency_key: `withdraw_release:${w.id}`,
        note: `Withdrawal rejected (${adminNote || 'Returned to available balance'})`,
        created_by: actorEmail
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true }
    );
  } else {
    // Record auditable 0-delta completion entry (funds were already reserved)
    await client.from('growth_wallet_ledger').upsert(
      {
        partner_id: w.partner_id,
        entry_type: 'WITHDRAWAL_PAID',
        amount: 0,
        withdrawal_id: w.id,
        idempotency_key: `withdraw_paid:${w.id}`,
        note: `Paid ₹${w.amount} via UPI (${w.upi_id}) • Ref: ${cleanRef}`,
        created_by: actorEmail
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true }
    );
  }

  await logGrowthAudit(client, {
    actorEmail,
    action: decision === 'Paid' ? 'WITHDRAWAL_PAID' : 'WITHDRAWAL_REJECTED',
    targetType: 'withdrawal',
    targetId: w.id,
    details: { amount: w.amount, upiId: w.upi_id, upiReference: cleanRef, adminNote }
  });

  return {
    ok: true,
    statusCode: 200,
    message:
      decision === 'Paid'
        ? `Marked ₹${w.amount} payout as Paid (UPI Ref: ${cleanRef}).`
        : `Rejected withdrawal and returned ₹${w.amount} to available balance.`
  };
}

/**
 * Builds the privacy-safe Growth Partner leaderboard (weekly, monthly, all_time).
 * Exposes ZERO private emails, phone numbers, or wallet balances.
 */
function buildLeaderboard(allPartners = [], allAttributions = [], windowKey = 'all_time') {
  const now = Date.now();
  const cutoff =
    windowKey === 'weekly'
      ? now - 7 * 24 * 3600 * 1000
      : windowKey === 'monthly'
        ? now - 30 * 24 * 3600 * 1000
        : 0;

  const stats = new Map();
  for (const p of allPartners || []) {
    if (p.role !== WORKSPACE_ROLES.PARTNER || p.status !== PARTNER_STATUS.APPROVED) continue;
    stats.set(p.id, {
      partnerId: p.id,
      displayName: p.full_name || 'Growth Partner',
      partnerCode: p.partner_code || 'DKGP',
      directReferrals: 0,
      teamReferrals: 0,
      totalReferrals: 0
    });
  }

  for (const a of allAttributions || []) {
    if (a.status !== 'Credited' || !a.partner_id) continue;
    const ts = new Date(a.credited_at || a.created_at || 0).getTime();
    if (cutoff > 0 && ts < cutoff) continue;

    const bucket = stats.get(a.partner_id);
    if (!bucket) continue;
    if (a.referral_type === 'direct') bucket.directReferrals += 1;
    else if (a.referral_type === 'team') bucket.teamReferrals += 1;
    bucket.totalReferrals = bucket.directReferrals + bucket.teamReferrals;
  }

  return Array.from(stats.values())
    .sort((a, b) => b.totalReferrals - a.totalReferrals || b.directReferrals - a.directReferrals)
    .slice(0, 15)
    .map((entry, idx) => ({
      rank: idx + 1,
      displayName: entry.displayName,
      partnerCode: entry.partnerCode,
      directReferrals: entry.directReferrals,
      teamReferrals: entry.teamReferrals,
      totalReferrals: entry.totalReferrals
    }));
}

/**
 * Loads the complete role-scoped Growth Hub dashboard payload for an authenticated
 * Growth Partner OR Growth Associate. Strictly isolates private financial data!
 */
export async function loadGrowthHubDashboard(verifiedPartner, client = supabaseAdmin) {
  const dbRow = await ensurePartnerDbRow(verifiedPartner, client);
  const isPartner = verifiedPartner.role === WORKSPACE_ROLES.PARTNER;
  const isAssociate = verifiedPartner.role === WORKSPACE_ROLES.ASSOCIATE;
  const isManager = verifiedPartner.role === WORKSPACE_ROLES.MANAGER;
  const partnerDbId = dbRow?.id || null;

  const networkSettings = await getGrowthNetworkSettings(client);

  // Fallback gracefully if Growth Hub SQL migration hasn't been executed yet
  if (!partnerDbId) {
    return {
      migrationRequired: true,
      profile: verifiedPartner,
      wallet: computeWalletSummaryFromLedger([], []),
      metrics: {
        successfulReferrals: 0,
        pendingReferrals: 0,
        totalAssociates: 0,
        directSuccessfulReferrals: 0,
        teamSuccessfulReferrals: 0
      },
      currentPartner: null,
      associates: [],
      referrals: [],
      transactions: [],
      withdrawals: [],
      claims: [],
      campaigns: [
        {
          id: 'default-2026',
          name: 'DAKH Internship Program 2026',
          description: 'Flagship ₹399 hands-on online internship with verified completion certificate.',
          program_fee: 399,
          direct_commission: 100,
          associate_commission: 70,
          team_commission: 30,
          status: 'Active'
        }
      ],
      leaderboard: { weekly: [], monthly: [], all_time: [] },
      promotion: {
        eligibleTarget: isAssociate ? WORKSPACE_ROLES.PARTNER : isPartner ? WORKSPACE_ROLES.MANAGER : null,
        settings: networkSettings,
        latestRequest: null
      },
      managerOverview: null
    };
  }

  const [
    { data: ledgerRows },
    { data: withdrawalRows },
    { data: ownAttributions },
    { data: campaigns },
    { data: claims },
    { data: allPartnersForBoard },
    { data: allCreditedForBoard },
    { data: ownPromoRequests }
  ] = await Promise.all([
    client
      .from('growth_wallet_ledger')
      .select('*')
      .eq('partner_id', partnerDbId)
      .order('created_at', { ascending: false })
      .limit(100),
    client
      .from('growth_withdrawals')
      .select('*')
      .eq('partner_id', partnerDbId)
      .order('created_at', { ascending: false })
      .limit(50),
    isAssociate
      ? client
          .from('growth_referral_attributions')
          .select('*, registrations(full_name, domain, plan_price, status, created_at)')
          .eq('associate_id', partnerDbId)
          .order('created_at', { ascending: false })
          .limit(100)
      : client
          .from('growth_referral_attributions')
          .select('*, registrations(full_name, domain, plan_price, status, created_at)')
          .eq('partner_id', partnerDbId)
          .order('created_at', { ascending: false })
          .limit(100),
    client
      .from('growth_campaigns')
      .select('*')
      .eq('status', 'Active')
      .order('created_at', { ascending: true }),
    client
      .from('growth_referral_claims')
      .select('*')
      .eq('partner_id', partnerDbId)
      .order('created_at', { ascending: false })
      .limit(30),
    (async () => {
      const first = await client
        .from('growth_partners')
        .select('id, full_name, partner_code, role, status, parent_partner_id, manager_id, college');
      if (!first.error && Array.isArray(first.data)) return first;
      const fallback = await client
        .from('growth_partners')
        .select('id, full_name, partner_code, role, status, parent_partner_id, college');
      return { data: Array.isArray(fallback.data) ? fallback.data : [] };
    })(),
    client
      .from('growth_referral_attributions')
      .select('id, partner_id, associate_id, referral_type, status, credited_at, created_at'),
    (async () => {
      try {
        return await client
          .from('growth_promotion_requests')
          .select('*')
          .eq('partner_id', partnerDbId)
          .order('created_at', { ascending: false })
          .limit(5);
      } catch {
        return { data: [] };
      }
    })()
  ]);

  const wallet = computeWalletSummaryFromLedger(ledgerRows || [], withdrawalRows || []);
  const attrs = ownAttributions || [];

  const successfulReferrals = attrs.filter((a) => a.status === 'Credited').length;
  const pendingReferrals = attrs.filter((a) => a.status === 'Pending').length;
  const directSuccessfulReferrals = attrs.filter((a) => a.status === 'Credited' && a.referral_type === 'direct').length;
  const teamSuccessfulReferrals = attrs.filter((a) => a.status === 'Credited' && a.referral_type === 'team').length;

  // Current Growth Partner info for Growth Associates (privacy-safe: name & code ONLY, zero wallet/contact!)
  let currentPartner = null;
  if (isAssociate && dbRow.parent_partner_id) {
    const parent = (allPartnersForBoard || []).find((p) => p.id === dbRow.parent_partner_id);
    if (parent) {
      currentPartner = {
        fullName: parent.full_name,
        partnerCode: parent.partner_code
      };
    }
  }

  // Only Growth Partners can view their assigned Growth Associates (single-level)
  let associates = [];
  if (isPartner) {
    const assocRows = (allPartnersForBoard || []).filter(
      (p) => p.parent_partner_id === partnerDbId && p.role === WORKSPACE_ROLES.ASSOCIATE
    );
    associates = assocRows.map((assoc) => {
      const assocAttrs = attrs.filter((a) => a.associate_id === assoc.id);
      const verifiedCount = assocAttrs.filter((a) => a.status === 'Credited').length;
      const pendingCount = assocAttrs.filter((a) => a.status === 'Pending').length;
      const partnerEarnedFromAssoc = assocAttrs
        .filter((a) => a.status === 'Credited')
        .reduce((sum, a) => sum + toNumber(a.team_commission, 30), 0);
      return {
        id: assoc.id,
        fullName: assoc.full_name,
        college: assoc.college,
        partnerCode: assoc.partner_code,
        status: assoc.status,
        verifiedReferrals: verifiedCount,
        pendingReferrals: pendingCount,
        partnerTeamEarnings: partnerEarnedFromAssoc
      };
    });
  }

  // Growth Manager Overview (read-only team monitoring across assigned Growth Partners — ZERO automatic multi-level payouts!)
  let managerOverview = null;
  if (isManager) {
    const assignedPartnerRows = (allPartnersForBoard || []).filter(
      (p) => p.manager_id === partnerDbId && p.role === WORKSPACE_ROLES.PARTNER
    );
    const assignedPartnerIds = new Set(assignedPartnerRows.map((p) => p.id));
    const teamAssociates = (allPartnersForBoard || []).filter(
      (p) => p.role === WORKSPACE_ROLES.ASSOCIATE && assignedPartnerIds.has(p.parent_partner_id)
    );

    const teamAttrs = (allCreditedForBoard || []).filter((a) => assignedPartnerIds.has(a.partner_id));
    const teamStats = assignedPartnerRows.map((p) => {
      const pAttrs = teamAttrs.filter((a) => a.partner_id === p.id);
      const directVerified = pAttrs.filter((a) => a.status === 'Credited' && a.referral_type === 'direct').length;
      const teamVerified = pAttrs.filter((a) => a.status === 'Credited' && a.referral_type === 'team').length;
      const pending = pAttrs.filter((a) => a.status === 'Pending').length;
      const pAssociates = teamAssociates.filter((a) => a.parent_partner_id === p.id);
      return {
        id: p.id,
        fullName: p.full_name,
        college: p.college,
        partnerCode: p.partner_code,
        status: p.status,
        associatesCount: pAssociates.length,
        directVerified,
        teamVerified,
        totalVerified: directVerified + teamVerified,
        pendingReferrals: pending
      };
    });

    const teamLeaderboard = [...teamStats]
      .sort((a, b) => b.totalVerified - a.totalVerified)
      .map((t, idx) => ({ rank: idx + 1, ...t }));

    const pendingRecommendations = teamStats
      .filter((t) => t.pendingReferrals > 0 || t.totalVerified >= networkSettings.min_referrals_for_manager)
      .map((t) => ({
        partnerId: t.id,
        partnerName: t.fullName,
        partnerCode: t.partnerCode,
        recommendation:
          t.totalVerified >= networkSettings.min_referrals_for_manager
            ? `Eligible for leadership review (${t.totalVerified} verified referrals, ${t.associatesCount} associates).`
            : `${t.pendingReferrals} pending referral(s) awaiting payment follow-up.`
      }));

    managerOverview = {
      totalAssignedPartners: assignedPartnerRows.length,
      totalAssociatesUnderTeams: teamAssociates.length,
      totalVerifiedRegistrations: teamStats.reduce((s, t) => s + t.totalVerified, 0),
      totalPendingRegistrations: teamStats.reduce((s, t) => s + t.pendingReferrals, 0),
      assignedPartners: teamStats,
      teamLeaderboard,
      pendingRecommendations
    };
  }

  const referrals = attrs.map((a) => ({
    id: a.id,
    registrationId: a.registration_id,
    studentName: a.registrations?.full_name || 'Student',
    domain: a.registrations?.domain || 'Internship',
    fee: a.registrations?.plan_price || `₹${a.program_fee}`,
    referralType: a.referral_type,
    referralCode: a.referral_code,
    commissionEarned:
      a.status === 'Credited'
        ? isAssociate
          ? toNumber(a.associate_commission, 70)
          : a.referral_type === 'direct'
            ? toNumber(a.direct_commission, 100)
            : toNumber(a.team_commission, 30)
        : 0,
    status: a.status,
    createdAt: a.created_at,
    creditedAt: a.credited_at
  }));

  const creditedBoardRows = (allCreditedForBoard || []).filter((a) => a.status === 'Credited');

  let achievement = null;
  try {
    achievement = await getOrAutoIssueAchievementCertificate(dbRow, successfulReferrals, client);
  } catch (achErr) {
    console.warn('[loadGrowthHubDashboard] Achievement lookup warning:', achErr?.message);
    achievement = {
      verifiedReferrals: successfulReferrals,
      threshold: 10,
      clampedCount: Math.min(successfulReferrals, 10),
      completionPercent: Math.min(100, Math.floor((Math.min(successfulReferrals, 10) / 10) * 100)),
      remainingReferrals: Math.max(0, 10 - successfulReferrals),
      eligible: false,
      roleAllowed: true,
      certificate: null,
      migrationRequired: true
    };
  }

  return {
    migrationRequired: false,
    profile: {
      ...verifiedPartner,
      dbId: partnerDbId,
      partnerCode: dbRow.partner_code || verifiedPartner.partnerCode,
      referralCode: dbRow.partner_code || verifiedPartner.partnerCode,
      teamInviteCode: isPartner ? dbRow.team_invite_code || verifiedPartner.teamInviteCode : null,
      upiId: dbRow.upi_id || verifiedPartner.upiId || ''
    },
    wallet,
    metrics: {
      successfulReferrals,
      pendingReferrals,
      totalAssociates: associates.length,
      directSuccessfulReferrals,
      teamSuccessfulReferrals
    },
    achievement,
    currentPartner,
    associates,
    referrals,
    transactions: ledgerRows || [],
    withdrawals: (withdrawalRows || []).map((w) => {
      const meta = parsePaymentMetadata(w.admin_note, w.upi_id);
      return {
        ...w,
        paymentMethod: meta.paymentMethod,
        proofUrl: meta.proofUrl,
        parsedNote: meta.adminNote,
        paymentDate: w.processed_at || w.created_at
      };
    }),
    claims: claims || [],
    campaigns: campaigns || [],
    leaderboard: {
      weekly: buildLeaderboard(allPartnersForBoard, creditedBoardRows, 'weekly'),
      monthly: buildLeaderboard(allPartnersForBoard, creditedBoardRows, 'monthly'),
      all_time: buildLeaderboard(allPartnersForBoard, creditedBoardRows, 'all_time')
    },
    promotion: {
      eligibleTarget: isAssociate ? WORKSPACE_ROLES.PARTNER : isPartner ? WORKSPACE_ROLES.MANAGER : null,
      settings: networkSettings,
      latestRequest: (ownPromoRequests || [])[0] || null
    },
    managerOverview
  };
}

/**
 * Loads configurable promotion eligibility rules & compliance toggle.
 */
export async function getGrowthNetworkSettings(client = supabaseAdmin) {
  const defaults = {
    id: 'default',
    min_referrals_for_partner: 5,
    min_referrals_for_manager: 25,
    min_active_associates_for_manager: 3,
    compensation_live_enabled: true
  };
  try {
    const { data, error } = await client
      .from('growth_network_settings')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();
    if (!error && data) return { ...defaults, ...data };
  } catch {
    // Table optional before SQL migration
  }
  return defaults;
}

/**
 * Admin-only: Updates promotion eligibility thresholds & compliance status.
 */
export async function saveGrowthNetworkSettings(settingsInput, actorEmail = 'admin', client = supabaseAdmin) {
  const payload = {
    id: 'default',
    min_referrals_for_partner: Math.max(0, Number(settingsInput.minReferralsForPartner ?? 5)),
    min_referrals_for_manager: Math.max(0, Number(settingsInput.minReferralsForManager ?? 25)),
    min_active_associates_for_manager: Math.max(0, Number(settingsInput.minActiveAssociatesForManager ?? 3)),
    compensation_live_enabled: settingsInput.compensationLiveEnabled !== false,
    updated_by: actorEmail,
    updated_at: new Date().toISOString()
  };

  const { data, error } = await client
    .from('growth_network_settings')
    .upsert(payload, { onConflict: 'id' })
    .select('*')
    .single();

  if (error) return { ok: false, statusCode: 500, error: error.message };

  await logGrowthAudit(client, {
    actorEmail,
    action: 'NETWORK_SETTINGS_UPDATED',
    targetType: 'settings',
    targetId: 'default',
    details: payload
  });

  return { ok: true, statusCode: 200, settings: data, message: 'Promotion & network settings updated.' };
}

/**
 * Growth Associate -> Growth Partner OR Growth Partner -> Growth Manager promotion request.
 */
export async function requestCareerPromotion(
  { partnerDbId, currentRole, statement = '', actorEmail },
  client = supabaseAdmin
) {
  if (!partnerDbId) return { ok: false, statusCode: 400, error: 'Partner profile not initialized.' };

  const targetRole =
    currentRole === WORKSPACE_ROLES.ASSOCIATE
      ? WORKSPACE_ROLES.PARTNER
      : currentRole === WORKSPACE_ROLES.PARTNER
        ? WORKSPACE_ROLES.MANAGER
        : null;

  if (!targetRole) {
    return { ok: false, statusCode: 400, error: 'Your current role is already at the top workspace tier.' };
  }

  // Prevent duplicate pending promotion requests
  const { data: existingPending } = await client
    .from('growth_promotion_requests')
    .select('id')
    .eq('partner_id', partnerDbId)
    .eq('status', 'Pending')
    .maybeSingle();

  if (existingPending) {
    return { ok: false, statusCode: 400, error: 'You already have a pending promotion request awaiting Admin review.' };
  }

  // Compute real verified sales & active team snapshots (never promote purely on headcount)
  const [{ data: attrs }, { data: assocs }] = await Promise.all([
    currentRole === WORKSPACE_ROLES.ASSOCIATE
      ? client.from('growth_referral_attributions').select('id').eq('associate_id', partnerDbId).eq('status', 'Credited')
      : client.from('growth_referral_attributions').select('id').eq('partner_id', partnerDbId).eq('status', 'Credited'),
    currentRole === WORKSPACE_ROLES.PARTNER
      ? client
          .from('growth_partners')
          .select('id')
          .eq('parent_partner_id', partnerDbId)
          .eq('role', WORKSPACE_ROLES.ASSOCIATE)
          .eq('status', PARTNER_STATUS.APPROVED)
      : Promise.resolve({ data: [] })
  ]);

  const verifiedCount = (attrs || []).length;
  const activeAssociatesCount = (assocs || []).length;

  const { data: created, error } = await client
    .from('growth_promotion_requests')
    .insert({
      partner_id: partnerDbId,
      from_role: currentRole,
      requested_role: targetRole,
      verified_referrals_snapshot: verifiedCount,
      active_associates_snapshot: activeAssociatesCount,
      statement: String(statement || '').trim() || null,
      status: 'Pending'
    })
    .select('*')
    .single();

  if (error) return { ok: false, statusCode: 500, error: error.message };

  await logGrowthAudit(client, {
    actorEmail,
    action: 'PROMOTION_REQUESTED',
    targetType: 'promotion',
    targetId: created.id,
    details: { currentRole, requestedRole: targetRole, verifiedCount, activeAssociatesCount }
  });

  return {
    ok: true,
    statusCode: 200,
    request: created,
    message: `Promotion request to ${targetRole === WORKSPACE_ROLES.PARTNER ? 'Growth Partner' : 'Growth Manager'} submitted for DAKH Admin evaluation.`
  };
}

/**
 * Admin-only: Approve or Reject a promotion request.
 * On approval:
 *   - Updates the EXISTING Auth account's app_metadata.role (ZERO new Auth accounts!).
 *   - Associate -> Partner: clears parent_partner_id = NULL (no future override to former partner),
 *     assigns unique team_invite_code, preserves ALL historical attributions & wallet ledger.
 *   - Partner -> Manager: sets role = 'growth_manager', clears parent_partner_id & manager_id,
 *     preserves ALL historical records.
 */
export async function reviewCareerPromotion(
  { requestId, decision, adminNote = '', actorEmail = 'admin' },
  client = supabaseAdmin
) {
  if (!requestId || (decision !== 'Approved' && decision !== 'Rejected')) {
    return { ok: false, statusCode: 400, error: 'Valid requestId and decision (Approved/Rejected) required.' };
  }

  const { data: reqRow } = await client
    .from('growth_promotion_requests')
    .select('*, growth_partners(*)')
    .eq('id', requestId)
    .maybeSingle();

  if (!reqRow) return { ok: false, statusCode: 404, error: 'Promotion request not found.' };
  if (reqRow.status !== 'Pending') {
    return { ok: false, statusCode: 400, error: `Promotion request is already ${reqRow.status}.` };
  }

  const partnerRow = reqRow.growth_partners;
  const nowIso = new Date().toISOString();

  if (decision === 'Approved' && partnerRow) {
    const newRole = reqRow.requested_role;
    const newInviteCode =
      newRole === WORKSPACE_ROLES.PARTNER
        ? partnerRow.team_invite_code || generateShortCode('TEAM')
        : null;

    const dbPatch = {
      role: newRole,
      parent_partner_id: null, // Independent: no future automatic commissions to former partner!
      ...(newRole === WORKSPACE_ROLES.MANAGER ? { manager_id: null, team_invite_code: null } : { team_invite_code: newInviteCode }),
      promoted_at: nowIso,
      updated_at: nowIso
    };

    const { error: dbErr } = await client
      .from('growth_partners')
      .update(dbPatch)
      .eq('id', partnerRow.id);

    if (dbErr) return { ok: false, statusCode: 500, error: dbErr.message };

    // Update EXISTING Supabase Auth account role cleanly (no second Auth account)
    if (partnerRow.auth_id) {
      const { data: authRes } = await client.auth.admin.getUserById(partnerRow.auth_id);
      const existingApp = authRes?.user?.app_metadata || {};
      await client.auth.admin.updateUserById(partnerRow.auth_id, {
        app_metadata: {
          ...existingApp,
          role: newRole,
          partner_status: PARTNER_STATUS.APPROVED,
          parent_partner_id: null,
          ...(newInviteCode ? { team_invite_code: newInviteCode } : { team_invite_code: null }),
          promoted_at: nowIso
        }
      });
    }
  }

  await client
    .from('growth_promotion_requests')
    .update({
      status: decision,
      admin_note: String(adminNote || '').trim() || null,
      reviewed_by: actorEmail,
      reviewed_at: nowIso
    })
    .eq('id', requestId);

  await logGrowthAudit(client, {
    actorEmail,
    action: `PROMOTION_${decision.toUpperCase()}`,
    targetType: 'promotion',
    targetId: requestId,
    details: {
      partnerId: reqRow.partner_id,
      fromRole: reqRow.from_role,
      toRole: reqRow.requested_role,
      adminNote
    }
  });

  return {
    ok: true,
    statusCode: 200,
    message:
      decision === 'Approved'
        ? `Promoted ${partnerRow?.full_name || 'partner'} to ${reqRow.requested_role.replace('_', ' ')}. Historical earnings preserved.`
        : 'Promotion request rejected.'
  };
}

/**
 * Admin-only: Assign (or unassign) a Growth Partner to an Approved Growth Manager.
 */
export async function assignPartnerToManager(
  { partnerDbId, managerDbId = null, actorEmail = 'admin' },
  client = supabaseAdmin
) {
  if (!partnerDbId) return { ok: false, statusCode: 400, error: 'Missing partnerDbId.' };

  const { data: partnerRow } = await client
    .from('growth_partners')
    .select('*')
    .eq('id', partnerDbId)
    .maybeSingle();

  if (!partnerRow || partnerRow.role !== WORKSPACE_ROLES.PARTNER) {
    return { ok: false, statusCode: 400, error: 'Only Growth Partners can be assigned to a Growth Manager.' };
  }

  if (managerDbId) {
    const { data: mgrRow } = await client
      .from('growth_partners')
      .select('id, role, status')
      .eq('id', managerDbId)
      .maybeSingle();
    if (!mgrRow || mgrRow.role !== WORKSPACE_ROLES.MANAGER || mgrRow.status !== PARTNER_STATUS.APPROVED) {
      return { ok: false, statusCode: 400, error: 'Target manager must be an Approved Growth Manager.' };
    }
  }

  const { error } = await client
    .from('growth_partners')
    .update({ manager_id: managerDbId || null, updated_at: new Date().toISOString() })
    .eq('id', partnerDbId);

  if (error) return { ok: false, statusCode: 500, error: error.message };

  await logGrowthAudit(client, {
    actorEmail,
    action: 'MANAGER_ASSIGNED',
    targetType: 'growth_partner',
    targetId: partnerDbId,
    details: { managerDbId }
  });

  return {
    ok: true,
    statusCode: 200,
    message: managerDbId ? 'Growth Partner assigned to Growth Manager.' : 'Growth Manager assignment cleared.'
  };
}

/**
 * Partner/Associate submits a 24-hour missing referral claim for Admin verification.
 */
export async function submitMissingReferralClaim(
  { partnerDbId, studentEmail, studentPhone = '', proofNote = '', actorEmail },
  client = supabaseAdmin
) {
  const cleanEmail = String(studentEmail || '').trim().toLowerCase();
  if (!partnerDbId) return { ok: false, statusCode: 400, error: 'Partner profile not initialized.' };
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, statusCode: 400, error: 'Please enter the student’s valid registered email.' };
  }

  // Locate registration within 24 hours
  const { data: reg } = await client
    .from('registrations')
    .select('id, email, phone, created_at')
    .ilike('email', cleanEmail)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!reg) {
    return { ok: false, statusCode: 404, error: 'No registration found for this student email.' };
  }

  const ageHours = (Date.now() - new Date(reg.created_at).getTime()) / (1000 * 3600);
  if (ageHours > 24) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Missing referral claims can only be submitted within 24 hours of student registration.'
    };
  }

  const { data: existingAttr } = await client
    .from('growth_referral_attributions')
    .select('id')
    .eq('registration_id', reg.id)
    .maybeSingle();

  if (existingAttr) {
    return { ok: false, statusCode: 400, error: 'This registration already has an attributed referral.' };
  }

  const { data: claim, error: cErr } = await client
    .from('growth_referral_claims')
    .insert({
      partner_id: partnerDbId,
      student_email: cleanEmail,
      student_phone: String(studentPhone || '').trim() || null,
      registration_id: reg.id,
      proof_note: String(proofNote || '').trim() || null,
      status: 'Pending'
    })
    .select('*')
    .single();

  if (cErr) return { ok: false, statusCode: 500, error: cErr.message };

  await logGrowthAudit(client, {
    actorEmail,
    action: 'REFERRAL_CLAIM_SUBMITTED',
    targetType: 'claim',
    targetId: claim.id,
    details: { studentEmail: cleanEmail, registrationId: reg.id }
  });

  return { ok: true, statusCode: 200, claim, message: 'Missing referral claim submitted for Admin verification.' };
}

/**
 * Safely encodes/decodes external payment metadata (method, proof URL, notes)
 * into growth_withdrawals.admin_note without requiring schema migrations.
 */
export function formatPaymentMetadata({ paymentMethod = 'UPI', proofUrl = '', adminNote = '' }) {
  const parts = [];
  const cleanMethod = paymentMethod === 'Bank Transfer' ? 'Bank Transfer' : 'UPI';
  parts.push(`[Method: ${cleanMethod}]`);
  const cleanProof = String(proofUrl || '').trim();
  if (cleanProof) {
    parts.push(`[Proof: ${cleanProof}]`);
  }
  const cleanNote = String(adminNote || '').trim();
  if (cleanNote) {
    parts.push(cleanNote);
  }
  return parts.join(' ');
}

export function parsePaymentMetadata(rawNote = '', upiId = '') {
  const text = String(rawNote || '');
  const methodMatch = text.match(/\[Method:\s*(UPI|Bank Transfer)\]/i);
  const proofMatch = text.match(/\[Proof:\s*(https?:\/\/[^\s\]]+)\]/i);
  const cleanNote = text
    .replace(/\[Method:\s*(?:UPI|Bank Transfer)\]\s*/gi, '')
    .replace(/\[Proof:\s*https?:\/\/[^\s\]]+\]\s*/gi, '')
    .trim();

  const paymentMethod = methodMatch
    ? methodMatch[1].toLowerCase() === 'bank transfer'
      ? 'Bank Transfer'
      : 'UPI'
    : String(upiId || '').toLowerCase().includes('bank')
      ? 'Bank Transfer'
      : 'UPI';

  return {
    paymentMethod,
    proofUrl: proofMatch ? proofMatch[1] : null,
    adminNote: cleanNote || ''
  };
}

function isSafeHttpUrl(raw) {
  if (!raw) return true;
  try {
    const u = new URL(String(raw).trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Loads comprehensive individual partner details for Workspace Admin:
 * Profile, Performance, Growth Network, Earnings, Payment History, Pending Withdrawals, Audit History.
 */
export async function loadAdminPartnerDetails(partnerIdentifier, client = supabaseAdmin) {
  const target = String(partnerIdentifier || '').trim();
  if (!target) {
    return { ok: false, statusCode: 400, error: 'Missing partnerId parameter.' };
  }

  const allPartnersList = await listGrowthPartners(client);
  const matched = (allPartnersList || []).find(
    (p) => p.id === target || p.dbId === target || (p.partnerCode && p.partnerCode.toLowerCase() === target.toLowerCase())
  );

  if (!matched) {
    return { ok: false, statusCode: 404, error: 'Growth partner not found.' };
  }

  // Ensure DB row exists so wallet/payment/network lookups always have a dbId
  let dbPartnerId = matched.dbId || null;
  let dbRow = null;
  try {
    if (dbPartnerId) {
      const { data } = await client.from('growth_partners').select('*').eq('id', dbPartnerId).maybeSingle();
      dbRow = data || null;
    } else if (matched.email) {
      const { data } = await client.from('growth_partners').select('*').ilike('email', matched.email).maybeSingle();
      dbRow = data || null;
      dbPartnerId = dbRow?.id || null;
    }
  } catch {
    // non-fatal
  }

  let ledgerRows = [];
  let withdrawalRows = [];
  let attributionRows = [];
  let allDbPartners = [];
  let auditLogs = [];

  try {
    const [pAllRes, lRes, wRes, aRes, audRes] = await Promise.all([
      client.from('growth_partners').select('*'),
      dbPartnerId
        ? client.from('growth_wallet_ledger').select('*').eq('partner_id', dbPartnerId).order('created_at', { ascending: false }).limit(200)
        : Promise.resolve({ data: [] }),
      dbPartnerId
        ? client.from('growth_withdrawals').select('*').eq('partner_id', dbPartnerId).order('created_at', { ascending: false }).limit(100)
        : Promise.resolve({ data: [] }),
      dbPartnerId
        ? client
            .from('growth_referral_attributions')
            .select('*, registrations(full_name, email, domain, status, created_at)')
            .or(`partner_id.eq.${dbPartnerId},associate_id.eq.${dbPartnerId}`)
            .order('created_at', { ascending: false })
            .limit(200)
        : Promise.resolve({ data: [] }),
      client.from('growth_audit_logs').select('*').order('created_at', { ascending: false }).limit(150)
    ]);

    allDbPartners = Array.isArray(pAllRes?.data) ? pAllRes.data : [];
    ledgerRows = Array.isArray(lRes?.data) ? lRes.data : [];
    withdrawalRows = Array.isArray(wRes?.data) ? wRes.data : [];
    attributionRows = Array.isArray(aRes?.data) ? aRes.data : [];
    const rawAudit = Array.isArray(audRes?.data) ? audRes.data : [];

    const withdrawalIdSet = new Set(withdrawalRows.map((w) => String(w.id)));
    auditLogs = rawAudit
      .filter((log) => {
        const tid = String(log.target_id || '');
        const detailsStr = JSON.stringify(log.details || {});
        return (
          tid === matched.id ||
          (dbPartnerId && tid === String(dbPartnerId)) ||
          withdrawalIdSet.has(tid) ||
          (dbPartnerId && detailsStr.includes(String(dbPartnerId))) ||
          (matched.email && detailsStr.toLowerCase().includes(matched.email.toLowerCase()))
        );
      })
      .slice(0, 30);
  } catch {
    // Graceful empty fallback if tables not migrated yet
  }

  const wallet = computeWalletSummaryFromLedger(ledgerRows, withdrawalRows);
  const eligibleForPayout = Number((wallet.availableBalance + wallet.reservedWithdrawalAmount).toFixed(2));

  // Performance metrics
  let directReferrals = 0;
  let teamReferrals = 0;
  let pendingRegistrations = 0;
  let verifiedRegistrations = 0;
  for (const attr of attributionRows) {
    if (attr.status === 'Credited') {
      verifiedRegistrations += 1;
      if (attr.referral_type === 'direct' || (matched.role === WORKSPACE_ROLES.ASSOCIATE && attr.associate_id === dbPartnerId)) {
        directReferrals += 1;
      } else {
        teamReferrals += 1;
      }
    } else if (attr.status === 'Pending') {
      pendingRegistrations += 1;
    }
  }
  const totalRegistrations = verifiedRegistrations + pendingRegistrations;
  const conversionRate = totalRegistrations > 0 ? Math.round((verifiedRegistrations / totalRegistrations) * 100) : 0;

  // Growth Network (Associates / Managed Partners / Parent Partner)
  const associates = dbPartnerId
    ? allDbPartners
        .filter((p) => p.parent_partner_id === dbPartnerId && p.role === WORKSPACE_ROLES.ASSOCIATE)
        .map((assoc) => {
          const assocAttrs = attributionRows.filter((a) => a.associate_id === assoc.id);
          const verified = assocAttrs.filter((a) => a.status === 'Credited').length;
          const pending = assocAttrs.filter((a) => a.status === 'Pending').length;
          const teamEarnings = assocAttrs
            .filter((a) => a.status === 'Credited')
            .reduce((sum, a) => sum + toNumber(a.team_commission, 30), 0);
          return {
            id: assoc.auth_id || assoc.id,
            dbId: assoc.id,
            fullName: assoc.full_name,
            email: assoc.email,
            college: assoc.college,
            partnerCode: assoc.partner_code,
            status: assoc.status,
            verifiedReferrals: verified,
            pendingReferrals: pending,
            partnerTeamEarnings: teamEarnings
          };
        })
    : [];

  const managedPartners =
    dbPartnerId && matched.role === WORKSPACE_ROLES.MANAGER
      ? allDbPartners
          .filter((p) => p.manager_id === dbPartnerId && p.role === WORKSPACE_ROLES.PARTNER)
          .map((p) => ({
            id: p.auth_id || p.id,
            dbId: p.id,
            fullName: p.full_name,
            email: p.email,
            partnerCode: p.partner_code,
            status: p.status,
            associatesCount: allDbPartners.filter((a) => a.parent_partner_id === p.id && a.role === WORKSPACE_ROLES.ASSOCIATE).length
          }))
      : [];

  const parentPartnerRow = dbRow?.parent_partner_id
    ? allDbPartners.find((p) => p.id === dbRow.parent_partner_id) || null
    : null;
  const managerRow = dbRow?.manager_id
    ? allDbPartners.find((p) => p.id === dbRow.manager_id) || null
    : null;

  // Enriched Payment History
  const paymentHistory = withdrawalRows.map((w) => {
    const meta = parsePaymentMetadata(w.admin_note, w.upi_id);
    return {
      id: w.id,
      amount: toNumber(w.amount, 0),
      status: w.status,
      upiId: w.upi_id,
      paymentMethod: meta.paymentMethod,
      utr: w.upi_reference || null,
      proofUrl: meta.proofUrl,
      adminNote: meta.adminNote,
      paymentDate: w.processed_at || w.created_at,
      requestedAt: w.created_at,
      processedBy: w.processed_by || null
    };
  });

  const pendingWithdrawals = paymentHistory.filter((p) => p.status === 'Pending');

  return {
    ok: true,
    statusCode: 200,
    partner: {
      id: matched.id,
      dbId: dbPartnerId,
      fullName: dbRow?.full_name || matched.fullName,
      email: dbRow?.email || matched.email,
      phone: dbRow?.phone || matched.phone || '',
      college: dbRow?.college || matched.college || '',
      partnerCode: dbRow?.partner_code || matched.partnerCode || '',
      teamInviteCode: dbRow?.team_invite_code || matched.teamInviteCode || null,
      role: dbRow?.role || matched.role,
      status: dbRow?.status || matched.status,
      upiId: dbRow?.upi_id || matched.upiId || '',
      createdAt: dbRow?.created_at || matched.createdAt || null,
      parentPartner: parentPartnerRow
        ? { id: parentPartnerRow.auth_id || parentPartnerRow.id, fullName: parentPartnerRow.full_name, partnerCode: parentPartnerRow.partner_code }
        : null,
      manager: managerRow
        ? { id: managerRow.auth_id || managerRow.id, fullName: managerRow.full_name, partnerCode: managerRow.partner_code }
        : null
    },
    performance: {
      directReferrals,
      teamReferrals,
      pendingRegistrations,
      verifiedRegistrations,
      totalRegistrations,
      conversionRate
    },
    network: {
      associates,
      managedPartners
    },
    earnings: {
      ...wallet,
      eligibleForPayout
    },
    paymentHistory,
    pendingWithdrawals,
    auditLogs
  };
}

/**
 * Records an externally completed UPI or Bank Transfer payout for a partner.
 * - Enforces >= ₹100 minimum payout policy.
 * - Prevents duplicate UTR/transaction references (409) & duplicate ledger credits via idempotency_key.
 * - Prevents negative wallet balances and payments exceeding eligible balance.
 * - Atomically reconciles a matching Pending withdrawal request OR deducts from available balance.
 * - Maintains immutable ledger + growth_audit_logs trail & displays immediately on partner dashboard.
 */
export async function recordExternalPartnerPayment(
  {
    partnerId,
    amount,
    paymentMethod = 'UPI',
    utr = '',
    paymentDate = null,
    proofUrl = '',
    adminNote = '',
    withdrawalId = null,
    actorEmail = 'admin'
  },
  client = supabaseAdmin
) {
  if (!partnerId) {
    return { ok: false, statusCode: 400, error: 'Missing partnerId.' };
  }

  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount < DEFAULT_COMMISSION_RULES.minWithdrawal) {
    return {
      ok: false,
      statusCode: 400,
      error: `Minimum payout amount is ₹${DEFAULT_COMMISSION_RULES.minWithdrawal}.`
    };
  }
  const cleanAmount = Number(numericAmount.toFixed(2));

  const cleanMethod = paymentMethod === 'Bank Transfer' ? 'Bank Transfer' : 'UPI';
  const cleanUtr = String(utr || '').trim();
  if (cleanUtr.length < 4) {
    return { ok: false, statusCode: 400, error: 'Please enter a valid UTR / transaction reference (at least 4 characters).' };
  }

  const cleanProof = String(proofUrl || '').trim();
  if (cleanProof && !isSafeHttpUrl(cleanProof)) {
    return { ok: false, statusCode: 400, error: 'Payment proof must be a valid http:// or https:// URL.' };
  }

  let resolvedPaymentDate = new Date().toISOString();
  if (paymentDate) {
    const parsed = new Date(paymentDate);
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, statusCode: 400, error: 'Invalid payment date.' };
    }
    resolvedPaymentDate = parsed.toISOString();
  }

  // Resolve partner DB row
  let partnerRow = null;
  const { data: byId } = await client.from('growth_partners').select('*').eq('id', partnerId).maybeSingle();
  partnerRow = byId || null;
  if (!partnerRow) {
    const { data: byAuth } = await client.from('growth_partners').select('*').eq('auth_id', partnerId).maybeSingle();
    partnerRow = byAuth || null;
  }
  if (!partnerRow) {
    return { ok: false, statusCode: 404, error: 'Partner record not found in growth_partners.' };
  }

  // 1. Prevent duplicate transaction references across all Paid withdrawals
  const { data: existingRef } = await client
    .from('growth_withdrawals')
    .select('id, status, upi_reference')
    .ilike('upi_reference', cleanUtr)
    .maybeSingle();

  if (existingRef) {
    return {
      ok: false,
      statusCode: 409,
      code: 'DUPLICATE_TRANSACTION',
      error: `Transaction reference "${cleanUtr}" has already been recorded. Duplicate payouts are blocked.`
    };
  }

  // 2. Load current ledger & withdrawals to compute authoritative wallet balances
  const [{ data: ledgerRows = [] }, { data: withdrawalRows = [] }] = await Promise.all([
    client.from('growth_wallet_ledger').select('*').eq('partner_id', partnerRow.id),
    client.from('growth_withdrawals').select('*').eq('partner_id', partnerRow.id)
  ]);

  const wallet = computeWalletSummaryFromLedger(ledgerRows || [], withdrawalRows || []);
  const formattedNote = formatPaymentMetadata({
    paymentMethod: cleanMethod,
    proofUrl: cleanProof,
    adminNote
  });

  // 3. Determine whether we are reconciling an existing Pending withdrawal request
  const pendingList = (withdrawalRows || []).filter((w) => w.status === 'Pending');
  let targetWithdrawal = null;

  if (withdrawalId) {
    targetWithdrawal = pendingList.find((w) => String(w.id) === String(withdrawalId)) || null;
    if (!targetWithdrawal) {
      return { ok: false, statusCode: 404, error: 'Selected pending withdrawal request was not found or is already processed.' };
    }
    if (Math.abs(toNumber(targetWithdrawal.amount, 0) - cleanAmount) > 0.01) {
      return {
        ok: false,
        statusCode: 400,
        error: `Amount mismatch: selected withdrawal request is for ₹${targetWithdrawal.amount}, but ₹${cleanAmount} was entered.`
      };
    }
  } else {
    // Auto-reconcile oldest Pending withdrawal with exact matching amount
    targetWithdrawal = pendingList.find((w) => Math.abs(toNumber(w.amount, 0) - cleanAmount) <= 0.01) || null;
  }

  let recordedWithdrawal = null;

  if (targetWithdrawal) {
    // Reconcile Pending withdrawal (funds were already reserved when requested -> 0-delta ledger completion)
    const { data: updatedW, error: updErr } = await client
      .from('growth_withdrawals')
      .update({
        status: 'Paid',
        upi_reference: cleanUtr,
        admin_note: formattedNote,
        processed_by: actorEmail,
        processed_at: resolvedPaymentDate
      })
      .eq('id', targetWithdrawal.id)
      .select('*')
      .single();

    if (updErr) return { ok: false, statusCode: 500, error: updErr.message };
    recordedWithdrawal = updatedW || { ...targetWithdrawal, status: 'Paid', upi_reference: cleanUtr };

    await client.from('growth_wallet_ledger').upsert(
      {
        partner_id: partnerRow.id,
        entry_type: 'WITHDRAWAL_PAID',
        amount: 0,
        withdrawal_id: targetWithdrawal.id,
        idempotency_key: `withdraw_paid:${targetWithdrawal.id}`,
        note: `Paid ₹${cleanAmount} via ${cleanMethod} • Ref: ${cleanUtr}`,
        created_by: actorEmail
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true }
    );
  } else {
    // Direct external payout against availableBalance (never allow negative wallet!)
    if (cleanAmount > wallet.availableBalance) {
      return {
        ok: false,
        statusCode: 400,
        code: 'INSUFFICIENT_BALANCE',
        error:
          wallet.reservedWithdrawalAmount > 0
            ? `Amount ₹${cleanAmount} exceeds available balance ₹${wallet.availableBalance} (₹${wallet.reservedWithdrawalAmount} is reserved in pending withdrawal requests — select a pending request to reconcile it).`
            : `Amount ₹${cleanAmount} exceeds partner's available balance of ₹${wallet.availableBalance}.`
      };
    }

    const { data: insertedW, error: insErr } = await client
      .from('growth_withdrawals')
      .insert({
        partner_id: partnerRow.id,
        amount: cleanAmount,
        upi_id: partnerRow.upi_id || (cleanMethod === 'Bank Transfer' ? 'Bank Transfer' : 'Manual UPI'),
        status: 'Paid',
        upi_reference: cleanUtr,
        admin_note: formattedNote,
        processed_by: actorEmail,
        processed_at: resolvedPaymentDate
      })
      .select('*')
      .single();

    if (insErr) return { ok: false, statusCode: 500, error: insErr.message };
    recordedWithdrawal = insertedW;

    const { error: ledErr } = await client.from('growth_wallet_ledger').insert({
      partner_id: partnerRow.id,
      entry_type: 'WITHDRAWAL_PAID',
      amount: -cleanAmount,
      withdrawal_id: insertedW?.id || null,
      idempotency_key: `external_payout:${cleanUtr.toLowerCase()}`,
      note: `Direct payout ₹${cleanAmount} via ${cleanMethod} • Ref: ${cleanUtr}`,
      created_by: actorEmail
    });

    if (ledErr) {
      // Roll back the withdrawal row if ledger insert failed (e.g. duplicate idempotency_key)
      if (insertedW?.id) {
        await client.from('growth_withdrawals').delete().eq('id', insertedW.id);
      }
      return {
        ok: false,
        statusCode: 409,
        code: 'DUPLICATE_TRANSACTION',
        error: 'Duplicate payment transaction detected. Wallet was not modified.'
      };
    }
  }

  await logGrowthAudit(client, {
    actorEmail,
    action: 'EXTERNAL_PAYMENT_RECORDED',
    targetType: 'withdrawal',
    targetId: recordedWithdrawal?.id || partnerRow.id,
    details: {
      partnerId: partnerRow.id,
      partnerEmail: partnerRow.email,
      amount: cleanAmount,
      paymentMethod: cleanMethod,
      utr: cleanUtr,
      paymentDate: resolvedPaymentDate,
      proofUrl: cleanProof || null,
      reconciledWithdrawalId: targetWithdrawal?.id || null,
      adminNote: String(adminNote || '').trim() || null
    }
  });

  // Recompute updated wallet
  const [{ data: updatedLedger = [] }, { data: updatedWithdrawals = [] }] = await Promise.all([
    client.from('growth_wallet_ledger').select('*').eq('partner_id', partnerRow.id),
    client.from('growth_withdrawals').select('*').eq('partner_id', partnerRow.id)
  ]);
  const updatedWallet = computeWalletSummaryFromLedger(updatedLedger || [], updatedWithdrawals || []);

  return {
    ok: true,
    statusCode: 200,
    reconciled: Boolean(targetWithdrawal),
    withdrawal: recordedWithdrawal,
    wallet: updatedWallet,
    message: targetWithdrawal
      ? `Recorded ₹${cleanAmount} ${cleanMethod} payment (Ref: ${cleanUtr}) and reconciled pending withdrawal request.`
      : `Recorded ₹${cleanAmount} ${cleanMethod} payment (Ref: ${cleanUtr}) and updated partner wallet.`
  };
}

/**
 * Updates a partner's designation (growth_associate | growth_partner | growth_manager)
 * on the existing Auth account + growth_partners table while preserving all history.
 */
export async function updatePartnerDesignationAdmin(
  { partnerAuthId, targetRole, actorEmail = 'admin' },
  client = supabaseAdmin
) {
  const cleanRole = String(targetRole || '').trim().toLowerCase();
  if (![WORKSPACE_ROLES.ASSOCIATE, WORKSPACE_ROLES.PARTNER, WORKSPACE_ROLES.MANAGER].includes(cleanRole)) {
    return { ok: false, statusCode: 400, error: 'Invalid designation. Must be growth_associate, growth_partner, or growth_manager.' };
  }
  if (!partnerAuthId) {
    return { ok: false, statusCode: 400, error: 'Missing partnerAuthId.' };
  }

  const { data: userRes, error: uErr } = await client.auth.admin.getUserById(partnerAuthId);
  if (uErr || !userRes?.user) {
    return { ok: false, statusCode: 404, error: 'Partner auth account not found.' };
  }

  const user = userRes.user;
  const currentRole = String(user.app_metadata?.role || WORKSPACE_ROLES.PARTNER).toLowerCase();
  const teamInviteCode =
    cleanRole === WORKSPACE_ROLES.PARTNER
      ? user.app_metadata?.team_invite_code || generateShortCode('TEAM')
      : user.app_metadata?.team_invite_code || null;

  const nowIso = new Date().toISOString();
  const nextMeta = {
    ...(user.app_metadata || {}),
    role: cleanRole,
    ...(teamInviteCode ? { team_invite_code: teamInviteCode } : {}),
    ...(cleanRole !== WORKSPACE_ROLES.ASSOCIATE
      ? { parent_partner_id: null, parent_partner_auth_id: null }
      : {}),
    role_updated_at: nowIso,
    role_updated_by: actorEmail
  };

  const { error: updAuthErr } = await client.auth.admin.updateUserById(partnerAuthId, {
    app_metadata: nextMeta
  });
  if (updAuthErr) {
    return { ok: false, statusCode: 500, error: updAuthErr.message };
  }

  await syncPartnerTableRow(client, {
    auth_id: partnerAuthId,
    email: (user.email || '').trim().toLowerCase(),
    full_name: user.user_metadata?.full_name || user.email,
    role: cleanRole,
    ...(teamInviteCode ? { team_invite_code: teamInviteCode } : {}),
    ...(cleanRole !== WORKSPACE_ROLES.ASSOCIATE ? { parent_partner_id: null } : {}),
    updated_at: nowIso
  });

  await logGrowthAudit(client, {
    actorEmail,
    action: 'DESIGNATION_UPDATED',
    targetType: 'partner',
    targetId: partnerAuthId,
    details: { email: user.email, fromRole: currentRole, toRole: cleanRole }
  });

  return {
    ok: true,
    statusCode: 200,
    role: cleanRole,
    message: `Designation updated to ${cleanRole.replace('_', ' ')}.`
  };
}
