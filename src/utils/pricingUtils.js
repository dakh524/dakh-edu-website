import { supabase } from '../lib/supabase';
import {
  isChristmasThemeActive,
  CHRISTMAS_GIFT_COUPON_CODE,
  CHRISTMAS_GIFT_DISCOUNT_AMOUNT,
  CHRISTMAS_GIFT_VALID_UNTIL
} from '../config/seasonalTheme';

function withSeasonalGiftCoupon(coupons = []) {
  const list = Array.isArray(coupons) ? [...coupons] : [];
  if (!isChristmasThemeActive()) return list;
  const alreadyPresent = list.some(
    (c) => String(c?.code || '').trim().toUpperCase() === CHRISTMAS_GIFT_COUPON_CODE
  );
  if (!alreadyPresent) {
    list.push({
      code: CHRISTMAS_GIFT_COUPON_CODE,
      discountType: 'flat',
      discountValue: CHRISTMAS_GIFT_DISCOUNT_AMOUNT,
      domain: 'All',
      modeOnly: 'Online',
      sendCredentials: true,
      validUntil: CHRISTMAS_GIFT_VALID_UNTIL,
      active: true,
      description: 'Christmas Gift Offer — Online 1-Month Internship at ₹349'
    });
  }
  return list;
}

export const PRICING_CONFIG_AUDIENCE = 'SYSTEM_PRICING_CONFIG';
export const PRICING_CONFIG_KEY = 'pricing_coupons_v1';

export const DEFAULT_PRICING_CONFIG = {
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

/**
 * Fetch live internship pricing & active coupon codes.
 * Tries /api/pricing-config first, then falls back cleanly to direct read-only Supabase lookup
 * and finally DEFAULT_PRICING_CONFIG.
 */
export async function fetchLivePricingConfig() {
  try {
    const res = await fetch('/api/pricing-config', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.success && data?.config) {
        return {
          ...DEFAULT_PRICING_CONFIG,
          ...data.config,
          coupons: withSeasonalGiftCoupon(
            Array.isArray(data.config.coupons) ? data.config.coupons : DEFAULT_PRICING_CONFIG.coupons
          )
        };
      }
    }
  } catch {
    // Fallback to direct read-only Supabase lookup
  }

  try {
    const { data, error } = await supabase
      .from('lms_announcements')
      .select('message')
      .eq('target_audience', PRICING_CONFIG_AUDIENCE)
      .eq('target_value', PRICING_CONFIG_KEY)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!error && data?.message) {
      const parsed = JSON.parse(data.message);
      return {
        ...DEFAULT_PRICING_CONFIG,
        ...parsed,
        coupons: withSeasonalGiftCoupon(
          Array.isArray(parsed.coupons) ? parsed.coupons : DEFAULT_PRICING_CONFIG.coupons
        )
      };
    }
  } catch {
    // Fallback to default
  }

  return {
    ...DEFAULT_PRICING_CONFIG,
    coupons: withSeasonalGiftCoupon(DEFAULT_PRICING_CONFIG.coupons)
  };
}

/**
 * Validate and apply a coupon code against a base internship price (and optional domain).
 */
export function applyCouponCode(basePrice, rawCode, coupons = [], selectedDomain = null) {
  const safeBase = Math.max(0, Number(basePrice) || 0);
  const normalizedCode = String(rawCode || '').trim().toUpperCase();

  if (!normalizedCode) {
    return {
      valid: false,
      coupon: null,
      discountAmount: 0,
      finalPrice: safeBase,
      sendCredentials: true,
      message: ''
    };
  }

  const list = Array.isArray(coupons) ? coupons : [];
  const matched = list.find((c) => String(c.code || '').trim().toUpperCase() === normalizedCode);

  if (!matched) {
    return {
      valid: false,
      coupon: null,
      discountAmount: 0,
      finalPrice: safeBase,
      sendCredentials: true,
      message: `Coupon code "${normalizedCode}" is not valid.`
    };
  }

  if (matched.active === false) {
    return {
      valid: false,
      coupon: null,
      discountAmount: 0,
      finalPrice: safeBase,
      sendCredentials: true,
      message: `Coupon code "${normalizedCode}" is currently inactive or expired.`
    };
  }

  // Validity Date check (IST)
  if (matched.validUntil && /^\d{4}-\d{2}-\d{2}$/.test(String(matched.validUntil).trim())) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const todayIst = `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}-${parts.find((p) => p.type === 'day')?.value}`;
    if (todayIst > String(matched.validUntil).trim()) {
      return {
        valid: false,
        coupon: null,
        discountAmount: 0,
        finalPrice: safeBase,
        sendCredentials: true,
        message: `Coupon code "${normalizedCode}" expired on ${matched.validUntil}.`
      };
    }
  }

  // Max Uses (People Limit) check
  const maxUses = Number(matched.maxUses) || 0;
  const usedCount = Number(matched.usedCount) || 0;
  if (maxUses > 0 && usedCount >= maxUses) {
    return {
      valid: false,
      coupon: null,
      discountAmount: 0,
      finalPrice: safeBase,
      sendCredentials: true,
      message: `Coupon code "${normalizedCode}" has reached its usage limit (${usedCount}/${maxUses} used).`
    };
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
  const finalPrice = Math.max(0, safeBase - discountAmount);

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
    coupon: matched,
    discountAmount,
    finalPrice,
    lockedDomain,
    autoSchedule,
    sendCredentials: matched.sendCredentials !== false,
    message:
      matched.discountType === 'percent'
        ? `${matched.code} applied: ${matched.discountValue}% OFF (Save ₹${discountAmount})`
        : `${matched.code} applied: Flat ₹${discountAmount} OFF`
  };
}
