import { supabaseAdmin } from './supabaseServer.js';
import { formatAchievementIssueDate } from './achievementCertificateGenerator.js';

export const ACHIEVEMENT_CERTIFICATE_TYPE = 'certificate_of_achievement';
export const ACHIEVEMENT_THRESHOLD = 10;
export const ACHIEVEMENT_LABEL = 'Certificate of Achievement';

export const GROWTH_MILESTONES = Object.freeze([
  { count: 10, title: 'Certificate of Achievement', key: 'certificate_of_achievement' },
  { count: 50, title: 'T-shirt & Goodies', key: 'tshirt_goodies' },
  { count: 80, title: 'Silver Achiever', key: 'silver_achiever' },
  { count: 100, title: 'Century Achiever', key: 'century_achiever' },
  { count: 150, title: 'Gold Achiever', key: 'gold_achiever' },
  { count: 250, title: 'Diamond Achiever', key: 'diamond_achiever' },
  { count: 500, title: 'Growth Manager Eligibility', key: 'growth_manager_eligibility' },
  { count: 1000, title: 'Elite Performer', key: 'elite_performer' },
  { count: 2000, title: 'Career Opportunity', key: 'career_opportunity' }
]);

const ELIGIBLE_ACHIEVEMENT_ROLES = new Set([
  'growth_associate',
  'growth_partner',
  'growth_manager'
]);

export function computeAchievementProgress(verifiedReferrals, threshold = ACHIEVEMENT_THRESHOLD) {
  const safeCount = Math.max(0, Math.floor(Number(verifiedReferrals) || 0));
  const clampedForCert = Math.min(safeCount, threshold);
  const completionPercent = Math.min(100, Math.floor((clampedForCert / threshold) * 100));
  const remainingReferrals = Math.max(0, threshold - safeCount);
  return {
    verifiedReferrals: safeCount,
    threshold,
    clampedCount: clampedForCert,
    completionPercent,
    remainingReferrals,
    eligible: safeCount >= threshold
  };
}

/**
 * Counts ONLY genuine verified paid referrals for a Growth member using the
 * existing growth_referral_attributions table (status === 'Credited').
 * Pending, rejected, duplicate, and refunded/reversed registrations are excluded.
 */
export async function countVerifiedPaidReferralsForMember(memberRow, client = supabaseAdmin) {
  if (!memberRow?.id) return 0;
  const role = String(memberRow.role || '').trim().toLowerCase();
  const isAssociate = role === 'growth_associate';

  const query = client
    .from('growth_referral_attributions')
    .select('id, status')
    .eq('status', 'Credited');

  const { data, error } = isAssociate
    ? await query.eq('associate_id', memberRow.id)
    : await query.eq('partner_id', memberRow.id);

  if (error) {
    if (error.code === '42P01') return 0;
    throw error;
  }
  return Array.isArray(data) ? data.length : 0;
}

function isMissingTableError(err) {
  return Boolean(
    err &&
      (err.code === '42P01' ||
        err.code === '42883' ||
        /growth_achievement_certificates|issue_growth_achievement_certificate/i.test(
          err.message || ''
        ))
  );
}

/**
 * Serializes a DB achievement certificate row to a clean API shape.
 */
export function formatAchievementRecord(row) {
  if (!row) return null;
  return {
    id: row.id,
    memberId: row.member_id,
    certificateId: row.certificate_id,
    recipientName: row.recipient_name,
    issueDateIso: row.issue_date,
    issueDate: formatAchievementIssueDate(row.issue_date),
    achievementType: row.achievement_type || ACHIEVEMENT_CERTIFICATE_TYPE,
    achievementLabel: ACHIEVEMENT_LABEL,
    milestoneThreshold: row.milestone_threshold || ACHIEVEMENT_THRESHOLD,
    status: row.status || 'Issued',
    celebrationSeen: Boolean(row.celebration_seen_at),
    celebrationSeenAt: row.celebration_seen_at || null
  };
}

/**
 * Atomically retrieves an existing achievement certificate or issues a new one
 * when verifiedReferrals >= 10. Prevents duplicate issuance even during simultaneous requests
 * and never regenerates the certificate ID or original issue date.
 */
export async function getOrAutoIssueAchievementCertificate(
  memberRow,
  verifiedReferrals,
  client = supabaseAdmin
) {
  const progress = computeAchievementProgress(verifiedReferrals, ACHIEVEMENT_THRESHOLD);
  const role = String(memberRow?.role || '').trim().toLowerCase();
  const roleAllowed = ELIGIBLE_ACHIEVEMENT_ROLES.has(role);

  if (!memberRow?.id || !roleAllowed) {
    return {
      ...progress,
      roleAllowed: false,
      eligible: false,
      certificate: null,
      migrationRequired: false
    };
  }

  // 1. Check for an existing issued certificate first
  const { data: existing, error: fetchErr } = await client
    .from('growth_achievement_certificates')
    .select('*')
    .eq('member_id', memberRow.id)
    .eq('achievement_type', ACHIEVEMENT_CERTIFICATE_TYPE)
    .maybeSingle();

  if (fetchErr) {
    if (isMissingTableError(fetchErr)) {
      return {
        ...progress,
        roleAllowed: true,
        certificate: null,
        migrationRequired: true
      };
    }
    throw fetchErr;
  }

  if (existing) {
    return {
      ...progress,
      roleAllowed: true,
      eligible: existing.status === 'Issued' ? true : progress.eligible,
      certificate: formatAchievementRecord(existing),
      migrationRequired: false
    };
  }

  // 2. Not yet eligible -> do not issue
  if (!progress.eligible) {
    return {
      ...progress,
      roleAllowed: true,
      certificate: null,
      migrationRequired: false
    };
  }

  // 3. Eligible (>= 10 genuine verified paid referrals) -> auto-issue atomically via RPC
  const recipientName = String(memberRow.full_name || '').trim() || 'DAKH Growth Member';
  const { data: rpcRow, error: rpcErr } = await client.rpc(
    'issue_growth_achievement_certificate',
    {
      p_member_id: memberRow.id,
      p_recipient_name: recipientName,
      p_verified_referrals: progress.verifiedReferrals,
      p_achievement_type: ACHIEVEMENT_CERTIFICATE_TYPE,
      p_milestone_threshold: ACHIEVEMENT_THRESHOLD
    }
  );

  if (!rpcErr && rpcRow) {
    const record = Array.isArray(rpcRow) ? rpcRow[0] : rpcRow;
    if (record) {
      return {
        ...progress,
        roleAllowed: true,
        certificate: formatAchievementRecord(record),
        migrationRequired: false
      };
    }
  }

  // Fallback if RPC wasn't created yet but table exists: race-safe insert with unique constraint retry
  if (rpcErr && !isMissingTableError(rpcErr)) {
    throw rpcErr;
  }

  const year = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric'
  }).format(new Date());

  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: latestRow } = await client
      .from('growth_achievement_certificates')
      .select('certificate_id')
      .ilike('certificate_id', `DES/GROWTH/${year}/%`)
      .order('certificate_id', { ascending: false })
      .limit(1)
      .maybeSingle();

    let nextNum = 1;
    if (latestRow?.certificate_id) {
      const m = latestRow.certificate_id.match(/(\d+)$/);
      if (m) nextNum = Number(m[1]) + 1;
    }
    const candidateCertId = `DES/GROWTH/${year}/${String(nextNum).padStart(6, '0')}`;

    const { data: inserted, error: insErr } = await client
      .from('growth_achievement_certificates')
      .insert([
        {
          member_id: memberRow.id,
          certificate_id: candidateCertId,
          recipient_name: recipientName,
          issue_date: new Date().toISOString(),
          achievement_type: ACHIEVEMENT_CERTIFICATE_TYPE,
          milestone_threshold: ACHIEVEMENT_THRESHOLD,
          verified_referrals_at_issue: progress.verifiedReferrals,
          status: 'Issued'
        }
      ])
      .select('*')
      .single();

    if (!insErr && inserted) {
      return {
        ...progress,
        roleAllowed: true,
        certificate: formatAchievementRecord(inserted),
        migrationRequired: false
      };
    }

    // Duplicate member (race condition) -> fetch and return the winning original record
    if (insErr?.code === '23505') {
      const { data: winner } = await client
        .from('growth_achievement_certificates')
        .select('*')
        .eq('member_id', memberRow.id)
        .eq('achievement_type', ACHIEVEMENT_CERTIFICATE_TYPE)
        .maybeSingle();
      if (winner) {
        return {
          ...progress,
          roleAllowed: true,
          certificate: formatAchievementRecord(winner),
          migrationRequired: false
        };
      }
      // Otherwise certificate_id collision; loop to increment
      continue;
    }

    if (isMissingTableError(insErr)) {
      return {
        ...progress,
        roleAllowed: true,
        certificate: null,
        migrationRequired: true
      };
    }

    throw insErr;
  }

  throw new Error('Unable to generate unique achievement certificate ID. Please retry.');
}

/**
 * Marks the unlock celebration as seen once for this member so confetti/animation plays only once.
 */
export async function markAchievementCelebrationSeen(memberId, client = supabaseAdmin) {
  if (!memberId) return { ok: false };
  const { data, error } = await client
    .from('growth_achievement_certificates')
    .update({ celebration_seen_at: new Date().toISOString() })
    .eq('member_id', memberId)
    .eq('achievement_type', ACHIEVEMENT_CERTIFICATE_TYPE)
    .is('celebration_seen_at', null)
    .select('id, celebration_seen_at')
    .maybeSingle();

  if (error && !isMissingTableError(error)) {
    throw error;
  }
  return { ok: true, celebrationSeenAt: data?.celebration_seen_at || new Date().toISOString() };
}

/**
 * Public read-only lookup for Certificate of Achievement verification by unique ID (DES/GROWTH/YYYY/000001).
 */
export async function lookupAchievementCertificateById(rawId, client = supabaseAdmin) {
  const cleanId = String(rawId || '').trim();
  if (!cleanId) return null;

  const { data, error } = await client
    .from('growth_achievement_certificates')
    .select('id, certificate_id, recipient_name, issue_date, achievement_type, status')
    .ilike('certificate_id', cleanId)
    .limit(1)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
  return data || null;
}
