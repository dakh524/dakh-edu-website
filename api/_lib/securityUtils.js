import crypto from 'crypto';
import { supabaseAdmin } from './supabaseServer.js';

// ============================================================================
// 1. HTML Escaping & URL Sanitization (Prevents HTML Injection / XSS in Emails)
// ============================================================================
const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

export function escapeHtml(input) {
  if (input === null || input === undefined) return '';
  return String(input).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] || ch);
}

/**
 * Validate and sanitize an action/redirect URL.
 * Permits only http: and https: URLs; rejects javascript:, data:, vbscript:, etc.
 */
export function sanitizeActionUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

// ============================================================================
// 2. Sliding-Window In-Memory Rate Limiter (Per-Instance Protection)
// ============================================================================
const rateLimitBuckets = new Map();

export function getClientIp(req) {
  const fwd = req?.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req?.headers?.['x-real-ip'] || req?.socket?.remoteAddress || 'unknown';
}

export function checkRateLimit(key, maxRequests = 20, windowMs = 60_000) {
  const now = Date.now();
  const bucketKey = String(key || 'global');
  let timestamps = rateLimitBuckets.get(bucketKey) || [];
  timestamps = timestamps.filter((ts) => now - ts < windowMs);

  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    rateLimitBuckets.set(bucketKey, timestamps);
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  timestamps.push(now);
  rateLimitBuckets.set(bucketKey, timestamps);

  // Periodic cleanup to keep memory bounded
  if (rateLimitBuckets.size > 2000) {
    for (const [k, list] of rateLimitBuckets.entries()) {
      const fresh = list.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) rateLimitBuckets.delete(k);
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - timestamps.length),
    retryAfterSec: 0
  };
}

// ============================================================================
// 3. Centralized JWT + Admin / Team RBAC Verification
// ============================================================================
export function getAllowedAdminEmails() {
  return [
    process.env.VITE_ADMIN_EMAIL,
    'ceo@dakhedusolutions.in',
    'dakhedusolution@gmail.com',
    'admin@dakhedusolutions.in'
  ]
    .filter(Boolean)
    .map((e) => e.trim().toLowerCase());
}

export async function verifyAdminOrTeam(req, { requireAdminOnly = true } = {}) {
  const authHeader = req?.headers?.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Unauthorized: Missing authorization header' };
  }

  const token = authHeader.split(' ')[1];
  if (!token) {
    return { ok: false, status: 401, error: 'Unauthorized: Empty bearer token' };
  }

  const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(token);
  if (authErr || !user || !user.email) {
    return { ok: false, status: 401, error: 'Unauthorized: Invalid or expired session' };
  }

  const cleanEmail = user.email.trim().toLowerCase();
  const isSuperAdmin = getAllowedAdminEmails().includes(cleanEmail);
  if (isSuperAdmin) {
    return { ok: true, user, role: 'admin', isAdmin: true, isTeam: true };
  }

  const { data: tm } = await supabaseAdmin
    .from('team_members')
    .select('id, role')
    .ilike('email', cleanEmail)
    .limit(1)
    .maybeSingle();

  const teamRole = (tm?.role || '').toLowerCase();
  const isTeamAdmin = ['admin', 'ceo', 'superadmin'].includes(teamRole);

  if (requireAdminOnly) {
    if (!isTeamAdmin) {
      return { ok: false, status: 403, error: 'Forbidden: Administrator access required' };
    }
    return { ok: true, user, role: teamRole, isAdmin: true, isTeam: true };
  }

  if (!tm) {
    return { ok: false, status: 403, error: 'Forbidden: Authorized Admin or Team Member access required' };
  }

  return { ok: true, user, role: teamRole || 'member', isAdmin: isTeamAdmin, isTeam: true };
}

// ============================================================================
// 4. Server-Side Pricing & Coupon Validation (Never Trust Client Price)
// ============================================================================
const DEFAULT_PRICING = {
  onlinePrice: 399,
  offlinePrice: 399,
  coupons: [
    {
      code: 'EXTRABONUS',
      discountType: 'flat',
      discountValue: 100,
      domain: 'All',
      sendCredentials: true,
      active: true
    }
  ]
};

function getTodayKolkataYMD() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return y && m && d ? `${y}-${m}-${d}` : new Date().toISOString().split('T')[0];
}

export function evaluateCouponOnServer({
  basePrice,
  couponCode,
  coupons = [],
  selectedDomain = '',
  usedCount = 0,
  todayYmd = getTodayKolkataYMD()
}) {
  const safeBase = Math.max(0, Math.round(Number(basePrice) || 0));
  const cleanCode = String(couponCode || '').trim().toUpperCase();

  if (!cleanCode) {
    return {
      valid: true,
      appliedCoupon: null,
      discountAmount: 0,
      finalPrice: safeBase,
      sendCredentials: true
    };
  }

  const matched = (Array.isArray(coupons) ? coupons : []).find(
    (c) => String(c.code || '').trim().toUpperCase() === cleanCode
  );

  if (!matched) {
    return { valid: false, error: `Coupon code "${cleanCode}" is not valid.` };
  }

  if (matched.active === false) {
    return { valid: false, error: `Coupon code "${cleanCode}" is currently inactive or expired.` };
  }

  if (matched.validUntil && /^\d{4}-\d{2}-\d{2}$/.test(String(matched.validUntil).trim())) {
    if (todayYmd > String(matched.validUntil).trim()) {
      return { valid: false, error: `Coupon code "${cleanCode}" expired on ${matched.validUntil}.` };
    }
  }

  const maxUses = Number(matched.maxUses) || 0;
  if (maxUses > 0 && Number(usedCount) >= maxUses) {
    return { valid: false, error: `Coupon code "${cleanCode}" has reached its maximum usage limit.` };
  }

  const couponDomain = String(matched.domain || 'All').trim();
  const lockedDomain = couponDomain && couponDomain.toLowerCase() !== 'all' ? couponDomain : null;

  let discountAmount = 0;
  if (matched.discountType === 'percent') {
    discountAmount = Math.round((safeBase * Math.min(100, Math.max(0, Number(matched.discountValue) || 0))) / 100);
  } else {
    discountAmount = Math.round(Math.max(0, Number(matched.discountValue) || 0));
  }
  discountAmount = Math.min(safeBase, discountAmount);

  const autoSchedule =
    matched.internshipStartDate && matched.internshipEndDate
      ? {
          startDate: matched.internshipStartDate,
          endDate: matched.internshipEndDate,
          duration: matched.internshipDuration || null,
          lockSchedule: Boolean(matched.autoSelectSchedule)
        }
      : null;

  return {
    valid: true,
    appliedCoupon: matched.code,
    discountAmount,
    finalPrice: Math.max(0, safeBase - discountAmount),
    lockedDomain,
    autoSchedule,
    sendCredentials: matched.sendCredentials !== false
  };
}

export async function computeServerRegistrationPrice({
  mode = 'Online',
  couponCode = '',
  selectedDomain = ''
}) {
  let config = DEFAULT_PRICING;
  try {
    const { data } = await supabaseAdmin
      .from('lms_announcements')
      .select('message')
      .eq('target_audience', 'SYSTEM_PRICING_CONFIG')
      .eq('target_value', 'pricing_coupons_v1')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (data?.message) {
      const parsed = JSON.parse(data.message);
      if (parsed && typeof parsed === 'object') config = parsed;
    }
  } catch (err) {
    console.warn('[securityUtils] Pricing config lookup warning:', err.message);
  }

  const isOffline = String(mode || '').toLowerCase().includes('offline');
  const basePrice = isOffline
    ? Math.max(0, Math.round(Number(config.offlinePrice ?? config.onlinePrice ?? 399) || 0))
    : Math.max(0, Math.round(Number(config.onlinePrice ?? 399) || 0));

  const cleanCode = String(couponCode || '').trim().toUpperCase();

  // Inject seasonal Christmas Gift Coupon (SANTA349 -> ₹50 off Online 1-Month = ₹349) strictly within 30-day IST window
  const nowMs = Date.now();
  const xmasStartMs = new Date('2026-12-18T00:00:00+05:30').getTime();
  const xmasEndMs = new Date('2027-01-17T00:00:00+05:30').getTime();
  const serverCoupons = Array.isArray(config.coupons) ? [...config.coupons] : [];
  if (
    nowMs >= xmasStartMs &&
    nowMs < xmasEndMs &&
    !isOffline &&
    !serverCoupons.some((c) => String(c?.code || '').trim().toUpperCase() === 'SANTA349')
  ) {
    serverCoupons.push({
      code: 'SANTA349',
      discountType: 'flat',
      discountValue: 50,
      domain: 'All',
      sendCredentials: true,
      validUntil: '2027-01-16',
      active: true
    });
  }

  let usedCount = 0;
  if (cleanCode) {
    try {
      const { count } = await supabaseAdmin
        .from('registrations')
        .select('id', { count: 'exact', head: true })
        .ilike('plan_name', `%[Coupon: ${cleanCode}]%`);
      usedCount = count || 0;
    } catch {}
  }

  return {
    basePrice,
    ...evaluateCouponOnServer({
      basePrice,
      couponCode: cleanCode,
      coupons: serverCoupons,
      selectedDomain,
      usedCount
    })
  };
}

// ============================================================================
// 5. Constant-Time Secret / Password Verification Helpers
// ============================================================================
export function constantTimeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
