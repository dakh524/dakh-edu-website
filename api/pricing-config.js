import { supabaseAdmin } from './_lib/supabaseServer.js';

const CONFIG_AUDIENCE = 'SYSTEM_PRICING_CONFIG';
const CONFIG_KEY = 'pricing_coupons_v1';
const CONFIG_TITLE = 'DAKH_PRICING_COUPONS_CONFIG';

const DEFAULT_CONFIG = {
  onlinePrice: 399,
  offlinePrice: 399,
  originalPrice: 499,
  offerBadgeText: 'Special Offer',
  coupons: [
    {
      code: 'EXTRABONUS',
      discountType: 'flat',
      discountValue: 100,
      domain: 'All',
      sendCredentials: true,
      active: true,
      description: 'Flat ₹100 Special Discount'
    }
  ]
};

function sanitizeConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const onlinePrice = Math.max(0, Math.round(Number(input.onlinePrice ?? DEFAULT_CONFIG.onlinePrice) || 0));
  const offlinePrice = Math.max(0, Math.round(Number(input.offlinePrice ?? onlinePrice) || 0));
  const originalPrice = Math.max(
    Math.max(onlinePrice, offlinePrice),
    Math.round(Number(input.originalPrice ?? DEFAULT_CONFIG.originalPrice) || 0)
  );
  const offerBadgeText = String(input.offerBadgeText || DEFAULT_CONFIG.offerBadgeText).trim().slice(0, 40) || 'Special Offer';

  const seen = new Set();
  const coupons = [];
  const rawCoupons = Array.isArray(input.coupons) ? input.coupons : DEFAULT_CONFIG.coupons;

  for (const item of rawCoupons) {
    if (!item || typeof item !== 'object') continue;
    const code = String(item.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32);
    if (!code || seen.has(code)) continue;
    seen.add(code);

    const discountType = item.discountType === 'percent' ? 'percent' : 'flat';
    let discountValue = Number(item.discountValue);
    if (!Number.isFinite(discountValue) || discountValue <= 0) continue;
    if (discountType === 'percent') {
      discountValue = Math.min(100, Math.round(discountValue));
    } else {
      discountValue = Math.round(discountValue);
    }

    coupons.push({
      code,
      discountType,
      discountValue,
      domain: String(item.domain || 'All').trim().slice(0, 80) || 'All',
      sendCredentials: item.sendCredentials !== false,
      active: item.active !== false,
      description: String(item.description || '').trim().slice(0, 100)
    });
  }

  return {
    onlinePrice,
    offlinePrice,
    originalPrice,
    offerBadgeText,
    coupons,
    updatedAt: new Date().toISOString()
  };
}

async function verifyAdmin(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Unauthorized: Missing authorization header' };
  }
  const token = authHeader.split(' ')[1];
  const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(token);
  if (authErr || !user) {
    return { ok: false, status: 401, error: 'Unauthorized: Invalid session token' };
  }

  const allowedAdmins = [
    process.env.VITE_ADMIN_EMAIL,
    'ceo@dakhedusolutions.in',
    'dakhedusolution@gmail.com',
    'admin@dakhedusolutions.in'
  ].filter(Boolean);

  let isAdmin = allowedAdmins.includes(user.email);
  if (!isAdmin) {
    const { data: tm } = await supabaseAdmin
      .from('team_members')
      .select('role')
      .eq('email', user.email)
      .maybeSingle();
    if (tm && ['admin', 'ceo', 'superadmin'].includes(tm.role?.toLowerCase())) {
      isAdmin = true;
    }
  }

  if (!isAdmin) {
    return { ok: false, status: 403, error: 'Forbidden: Admin access required' };
  }
  return { ok: true, user };
}

/**
 * GET /api/pricing-config  — Public read of live internship pricing & active coupon codes
 * POST /api/pricing-config — Admin-only update of internship pricing & coupon codes
 *
 * Persisted cleanly in existing Supabase `lms_announcements` table (no schema migration required).
 */
export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');

  try {
    if (req.method === 'GET') {
      const { data, error } = await supabaseAdmin
        .from('lms_announcements')
        .select('id, message, created_at')
        .eq('target_audience', CONFIG_AUDIENCE)
        .eq('target_value', CONFIG_KEY)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error || !data?.message) {
        return res.status(200).json({ success: true, config: DEFAULT_CONFIG, source: 'default' });
      }

      try {
        const parsed = JSON.parse(data.message);
        return res.status(200).json({ success: true, config: sanitizeConfig(parsed), source: 'database' });
      } catch {
        return res.status(200).json({ success: true, config: DEFAULT_CONFIG, source: 'default' });
      }
    }

    if (req.method === 'POST') {
      const auth = await verifyAdmin(req);
      if (!auth.ok) {
        return res.status(auth.status).json({ success: false, error: auth.error });
      }

      const incoming = req.body?.config || req.body;
      const sanitized = sanitizeConfig(incoming);

      const { data: existing } = await supabaseAdmin
        .from('lms_announcements')
        .select('id')
        .eq('target_audience', CONFIG_AUDIENCE)
        .eq('target_value', CONFIG_KEY)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existing?.id) {
        const { error: updErr } = await supabaseAdmin
          .from('lms_announcements')
          .update({
            title: CONFIG_TITLE,
            message: JSON.stringify(sanitized)
          })
          .eq('id', existing.id);

        if (updErr) throw updErr;
      } else {
        const { error: insErr } = await supabaseAdmin
          .from('lms_announcements')
          .insert([{
            title: CONFIG_TITLE,
            message: JSON.stringify(sanitized),
            target_audience: CONFIG_AUDIENCE,
            target_value: CONFIG_KEY
          }]);

        if (insErr) throw insErr;
      }

      return res.status(200).json({ success: true, config: sanitized });
    }

    return res.status(405).json({ success: false, error: 'Method not allowed' });
  } catch (err) {
    console.error('[pricing-config] Error:', err);
    return res.status(500).json({ success: false, error: err.message || 'Failed to process pricing configuration' });
  }
}
