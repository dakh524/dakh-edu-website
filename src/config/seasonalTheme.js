/**
 * Centralized Seasonal Theme Configuration (DAKH Edu Solutions Homepage Only)
 *
 * Active window: Exactly 30 days in Asia/Kolkata (+05:30) timezone.
 * Automatically restores the original homepage once CHRISTMAS_THEME_END passes —
 * zero manual redeployment required.
 *
 * To disable immediately:
 * - Set CHRISTMAS_THEME_ENABLED = false here, OR
 * - Set VITE_CHRISTMAS_THEME_ENABLED="false" in Vercel Environment Variables.
 */

export const CHRISTMAS_THEME_ENABLED = true;
export const CHRISTMAS_THEME_START = '2026-12-18T00:00:00+05:30';
export const CHRISTMAS_THEME_END = '2027-01-17T00:00:00+05:30'; // Exactly 30 days later (Asia/Kolkata)
export const CHRISTMAS_THEME_TIMEZONE = 'Asia/Kolkata';

// Seasonal Gift Box Internship Offer (Online 1 Month at ₹349 = ₹50 off ₹399)
export const CHRISTMAS_GIFT_COUPON_CODE = 'SANTA349';
export const CHRISTMAS_GIFT_DISCOUNT_AMOUNT = 50;
export const CHRISTMAS_GIFT_OFFER_PRICE = 349;
export const CHRISTMAS_GIFT_VALID_UNTIL = '2027-01-16';

function resolveEnvOverride() {
  try {
    const raw = import.meta?.env?.VITE_CHRISTMAS_THEME_ENABLED;
    if (raw === undefined || raw === null || raw === '') return null;
    const normalized = String(raw).trim().toLowerCase();
    if (normalized === 'false' || normalized === '0' || normalized === 'off') return false;
    if (normalized === 'true' || normalized === '1' || normalized === 'on') return true;
  } catch {
    // Running outside Vite (e.g. Node unit tests)
  }
  return null;
}

/**
 * Evaluates whether the temporary Christmas homepage theme is currently active.
 * Uses strict UTC epoch comparison derived from explicit +05:30 (Asia/Kolkata) ISO timestamps
 * so behavior is identical regardless of the visitor's local browser timezone.
 */
export function isChristmasThemeActive(
  now = new Date(),
  overrides = {}
) {
  const envOverride = resolveEnvOverride();
  const enabled =
    typeof overrides.enabled === 'boolean'
      ? overrides.enabled
      : envOverride !== null
        ? envOverride
        : CHRISTMAS_THEME_ENABLED;

  if (!enabled) return false;

  const startStr = overrides.start || CHRISTMAS_THEME_START;
  const endStr = overrides.end || CHRISTMAS_THEME_END;

  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const startMs = new Date(startStr).getTime();
  const endMs = new Date(endStr).getTime();

  if (Number.isNaN(nowMs) || Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return false;
  }

  return nowMs >= startMs && nowMs < endMs;
}
