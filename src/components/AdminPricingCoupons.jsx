import { useState, useEffect } from 'react';
import {
  Tag,
  IndianRupee,
  Plus,
  Trash2,
  Save,
  Loader2,
  CheckCircle2,
  Percent,
  Power,
  RefreshCw,
  AlertCircle,
  Edit3,
  Calendar,
  X
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { DEFAULT_PRICING_CONFIG, fetchLivePricingConfig } from '../utils/pricingUtils';

const COUPON_DOMAINS = [
  'All',
  'Project Based',
  'AWS Cloud Foundations',
  'PCB Design',
  'Web Development',
  'Full Stack Development',
  'Generative AI',
  'Vibe Coding',
  'Data Science',
  'UI/UX Design',
  'App Development'
];

const AdminPricingCoupons = () => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusBanner, setStatusBanner] = useState(null); // { type: 'success' | 'error', text }

  const [onlinePrice, setOnlinePrice] = useState(DEFAULT_PRICING_CONFIG.onlinePrice);
  const [offlinePrice, setOfflinePrice] = useState(DEFAULT_PRICING_CONFIG.offlinePrice);
  const [originalPrice, setOriginalPrice] = useState(DEFAULT_PRICING_CONFIG.originalPrice);
  const [offerBadgeText, setOfferBadgeText] = useState(DEFAULT_PRICING_CONFIG.offerBadgeText);
  const [coupons, setCoupons] = useState(DEFAULT_PRICING_CONFIG.coupons);

  // New / Edit coupon form
  const [editingCouponCode, setEditingCouponCode] = useState(null);
  const [newCode, setNewCode] = useState('');
  const [newDiscountType, setNewDiscountType] = useState('flat'); // 'flat' | 'percent'
  const [newDiscountValue, setNewDiscountValue] = useState('100');
  const [newDomain, setNewDomain] = useState('All');
  const [newSendCredentials, setNewSendCredentials] = useState(true);
  const [newValidUntil, setNewValidUntil] = useState('');
  const [newMaxUses, setNewMaxUses] = useState('');
  const [newStartDate, setNewStartDate] = useState('');
  const [newEndDate, setNewEndDate] = useState('');
  const [newScheduleDays, setNewScheduleDays] = useState('30');
  const [newAutoSelectSchedule, setNewAutoSelectSchedule] = useState(true);
  const [newDescription, setNewDescription] = useState('');

  const computeInclusiveEnd = (startYmd, daysNum) => {
    if (!startYmd || !/^\d{4}-\d{2}-\d{2}$/.test(startYmd)) return '';
    const n = parseInt(daysNum, 10);
    if (!n || n <= 0) return '';
    const [y, m, d] = startYmd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + n - 1);
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  };

  const computeInclusiveDays = (startYmd, endYmd) => {
    if (!startYmd || !endYmd || !/^\d{4}-\d{2}-\d{2}$/.test(startYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(endYmd)) return '';
    const [y1, m1, d1] = startYmd.split('-').map(Number);
    const [y2, m2, d2] = endYmd.split('-').map(Number);
    const diff = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000) + 1;
    return diff > 0 ? String(diff) : '';
  };

  const resetCouponForm = () => {
    setEditingCouponCode(null);
    setNewCode('');
    setNewDiscountType('flat');
    setNewDiscountValue('100');
    setNewDomain('All');
    setNewSendCredentials(true);
    setNewValidUntil('');
    setNewMaxUses('');
    setNewStartDate('');
    setNewEndDate('');
    setNewScheduleDays('30');
    setNewAutoSelectSchedule(true);
    setNewDescription('');
  };

  const handleStartEditCoupon = (coupon) => {
    setEditingCouponCode(coupon.code);
    setNewCode(coupon.code);
    setNewDiscountType(coupon.discountType || 'flat');
    setNewDiscountValue(String(coupon.discountValue || 100));
    setNewDomain(coupon.domain || 'All');
    setNewSendCredentials(coupon.sendCredentials !== false);
    setNewValidUntil(coupon.validUntil || '');
    setNewMaxUses(coupon.maxUses ? String(coupon.maxUses) : '');
    setNewStartDate(coupon.internshipStartDate || '');
    setNewEndDate(coupon.internshipEndDate || '');
    const durMatch = String(coupon.internshipDuration || '').match(/(\d+)/);
    setNewScheduleDays(
      durMatch?.[1] ||
      computeInclusiveDays(coupon.internshipStartDate, coupon.internshipEndDate) ||
      '30'
    );
    setNewAutoSelectSchedule(coupon.autoSelectSchedule !== false);
    setNewDescription(coupon.description || '');
    setStatusBanner(null);
  };

  const loadConfig = async () => {
    setLoading(true);
    setStatusBanner(null);
    try {
      const cfg = await fetchLivePricingConfig();
      setOnlinePrice(cfg.onlinePrice);
      setOfflinePrice(cfg.offlinePrice);
      setOriginalPrice(cfg.originalPrice);
      setOfferBadgeText(cfg.offerBadgeText || 'Special Offer');
      setCoupons(Array.isArray(cfg.coupons) ? cfg.coupons : []);
    } catch (err) {
      setStatusBanner({ type: 'error', text: err.message || 'Failed to load pricing settings.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadConfig();
  }, []);

  const persistConfig = async (nextConfig, successMessage) => {
    setSaving(true);
    setStatusBanner(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/pricing-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({ config: nextConfig })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || `HTTP ${res.status}: Failed to save settings`);
      }

      const saved = data.config;
      setOnlinePrice(saved.onlinePrice);
      setOfflinePrice(saved.offlinePrice);
      setOriginalPrice(saved.originalPrice);
      setOfferBadgeText(saved.offerBadgeText);
      setCoupons(saved.coupons || []);
      setStatusBanner({ type: 'success', text: successMessage || 'Pricing & coupon settings saved live!' });
    } catch (err) {
      setStatusBanner({ type: 'error', text: err.message || 'Failed to save pricing configuration.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSavePricing = async (e) => {
    e.preventDefault();
    const online = Math.max(0, Math.round(Number(onlinePrice) || 0));
    const offline = Math.max(0, Math.round(Number(offlinePrice) || 0));
    const orig = Math.max(Math.max(online, offline), Math.round(Number(originalPrice) || 0));

    await persistConfig(
      {
        onlinePrice: online,
        offlinePrice: offline,
        originalPrice: orig,
        offerBadgeText: offerBadgeText.trim() || 'Special Offer',
        coupons
      },
      `Live internship pricing updated! Online: ₹${online} | Offline: ₹${offline}`
    );
  };

  const handleAddCoupon = async (e) => {
    e.preventDefault();
    const cleanedCode = newCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const numericVal = Math.round(Number(newDiscountValue) || 0);

    if (!cleanedCode) {
      setStatusBanner({ type: 'error', text: 'Please enter a valid coupon code (letters/numbers only).' });
      return;
    }
    if (numericVal <= 0) {
      setStatusBanner({ type: 'error', text: 'Discount value must be greater than 0.' });
      return;
    }
    if (newDiscountType === 'percent' && numericVal > 100) {
      setStatusBanner({ type: 'error', text: 'Percentage discount cannot exceed 100%.' });
      return;
    }
    if (!editingCouponCode && coupons.some((c) => c.code.toUpperCase() === cleanedCode)) {
      setStatusBanner({ type: 'error', text: `Coupon code "${cleanedCode}" already exists.` });
      return;
    }

    if ((newStartDate && !newEndDate) || (!newStartDate && newEndDate)) {
      setStatusBanner({ type: 'error', text: 'Please provide both Internship Start Date and End Date, or leave both blank.' });
      return;
    }

    const inclusiveDays = newStartDate && newEndDate ? computeInclusiveDays(newStartDate, newEndDate) : '';
    const couponEntry = {
      code: cleanedCode,
      discountType: newDiscountType,
      discountValue: numericVal,
      domain: newDomain || 'All',
      sendCredentials: Boolean(newSendCredentials),
      validUntil: newValidUntil.trim() || null,
      maxUses: newMaxUses.trim() ? Math.max(1, Math.round(Number(newMaxUses) || 0)) : null,
      internshipStartDate: newStartDate.trim() || null,
      internshipEndDate: newEndDate.trim() || null,
      internshipDuration: inclusiveDays ? `${inclusiveDays} Days` : null,
      autoSelectSchedule: Boolean(newStartDate && newEndDate && newAutoSelectSchedule),
      active: editingCouponCode
        ? (coupons.find((c) => c.code === editingCouponCode)?.active !== false)
        : true,
      description:
        newDescription.trim() ||
        (newDiscountType === 'percent' ? `${numericVal}% Off Internship Fee` : `Flat ₹${numericVal} Off`)
    };

    const updatedCoupons = editingCouponCode
      ? coupons.map((c) => (c.code === editingCouponCode ? { ...c, ...couponEntry } : c))
      : [couponEntry, ...coupons];

    await persistConfig(
      {
        onlinePrice: Number(onlinePrice) || 0,
        offlinePrice: Number(offlinePrice) || 0,
        originalPrice: Number(originalPrice) || 0,
        offerBadgeText,
        coupons: updatedCoupons
      },
      editingCouponCode
        ? `Coupon "${cleanedCode}" updated!`
        : `Coupon "${cleanedCode}" created & activated!`
    );

    resetCouponForm();
  };

  const handleToggleCouponCredentials = async (code) => {
    const updatedCoupons = coupons.map((c) =>
      c.code === code ? { ...c, sendCredentials: c.sendCredentials === false } : c
    );
    await persistConfig(
      {
        onlinePrice: Number(onlinePrice) || 0,
        offlinePrice: Number(offlinePrice) || 0,
        originalPrice: Number(originalPrice) || 0,
        offerBadgeText,
        coupons: updatedCoupons
      },
      `Portal credentials setting updated for "${code}".`
    );
  };

  const handleToggleCoupon = async (code) => {
    const updatedCoupons = coupons.map((c) =>
      c.code === code ? { ...c, active: !c.active } : c
    );
    await persistConfig(
      {
        onlinePrice: Number(onlinePrice) || 0,
        offlinePrice: Number(offlinePrice) || 0,
        originalPrice: Number(originalPrice) || 0,
        offerBadgeText,
        coupons: updatedCoupons
      },
      `Coupon "${code}" status updated.`
    );
  };

  const handleDeleteCoupon = async (code) => {
    if (!window.confirm(`Delete coupon code "${code}"?`)) return;
    const updatedCoupons = coupons.filter((c) => c.code !== code);
    await persistConfig(
      {
        onlinePrice: Number(onlinePrice) || 0,
        offlinePrice: Number(offlinePrice) || 0,
        originalPrice: Number(originalPrice) || 0,
        offerBadgeText,
        coupons: updatedCoupons
      },
      `Coupon "${code}" deleted.`
    );
  };

  if (loading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center text-slate-500">
        <Loader2 className="w-8 h-8 animate-spin text-purple-600 mb-3" />
        <p className="text-sm font-bold">Loading live pricing &amp; coupon configuration...</p>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-slate-900 flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-2xl bg-gradient-to-tr from-[#620866] to-orange-500 text-white flex items-center justify-center shadow-sm">
              <Tag className="w-4 h-4" />
            </span>
            Internship Pricing &amp; Coupon Manager
          </h2>
          <p className="text-slate-500 font-medium text-sm mt-1">
            Update live internship fees and manage discount coupon codes across Home, Internship, and Registration pages.
          </p>
        </div>
        <button
          type="button"
          onClick={loadConfig}
          disabled={saving}
          className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center gap-2 self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {/* Status Notification */}
      {statusBanner && (
        <div
          className={`p-4 rounded-2xl border text-sm font-bold flex items-center gap-2.5 ${
            statusBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {statusBanner.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
          )}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* Section 1: Live Internship Pricing */}
      <form
        onSubmit={handleSavePricing}
        className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 shadow-sm space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
              <IndianRupee className="w-5 h-5 text-purple-600" />
              Live Internship Fees
            </h3>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Changes take effect immediately on the Apply Internship form, UPI QR payment amount, and Internship pricing cards.
            </p>
          </div>
          <div className="px-4 py-2 rounded-2xl bg-purple-50 border border-purple-100 text-right">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-purple-600">Live Fee Preview</div>
            <div className="text-lg font-black text-slate-900 flex items-center gap-2 justify-end">
              {Number(originalPrice) > Number(onlinePrice) && (
                <span className="text-xs line-through text-slate-400">₹{originalPrice}</span>
              )}
              <span className="text-purple-700">₹{onlinePrice}</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider mb-1.5">
              Online Mode Price (₹)
            </label>
            <input
              type="number"
              min="0"
              required
              value={onlinePrice}
              onChange={(e) => setOnlinePrice(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none text-base font-black text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider mb-1.5">
              Offline Mode Price (₹)
            </label>
            <input
              type="number"
              min="0"
              required
              value={offlinePrice}
              onChange={(e) => setOfflinePrice(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none text-base font-black text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider mb-1.5">
              Original / MRP Price (₹)
            </label>
            <input
              type="number"
              min="0"
              required
              value={originalPrice}
              onChange={(e) => setOriginalPrice(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none text-base font-black text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-extrabold text-slate-700 uppercase tracking-wider mb-1.5">
              Offer Badge Text
            </label>
            <input
              type="text"
              maxLength={40}
              value={offerBadgeText}
              onChange={(e) => setOfferBadgeText(e.target.value)}
              placeholder="Special Offer"
              className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none text-sm font-bold text-slate-900"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-3 rounded-xl bg-gradient-to-r from-[#620866] to-orange-500 hover:from-[#4f0653] hover:to-orange-600 text-white font-black text-sm shadow-md transition-all flex items-center gap-2 disabled:opacity-60 cursor-pointer"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {saving ? 'Saving Pricing...' : 'Save Live Internship Pricing'}
          </button>
        </div>
      </form>

      {/* Section 2: Coupon Code Manager */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 shadow-sm space-y-6">
        <div className="border-b border-slate-100 pb-4">
          <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <Percent className="w-5 h-5 text-orange-500" />
            Coupon Code Manager
          </h3>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Create flat (₹) or percentage (%) discount coupon codes. Students apply these in the Coupon Code section (separate from Referral Code).
          </p>
        </div>

        {/* Add / Edit Coupon Form */}
        <form onSubmit={handleAddCoupon} className="bg-slate-50 p-5 rounded-2xl border border-slate-200/70 space-y-4">
          {editingCouponCode && (
            <div className="flex items-center justify-between gap-2 bg-purple-100/80 border border-purple-200 px-3.5 py-2 rounded-xl text-xs font-extrabold text-purple-900">
              <span>Editing Coupon: <span className="font-mono">{editingCouponCode}</span></span>
              <button
                type="button"
                onClick={resetCouponForm}
                className="inline-flex items-center gap-1 text-purple-700 hover:text-purple-950 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" /> Cancel Edit
              </button>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                Coupon Code *
              </label>
              <input
                type="text"
                required
                disabled={Boolean(editingCouponCode)}
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                placeholder="e.g. DAKH50"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-mono font-bold text-sm text-slate-900 uppercase focus:border-purple-500 outline-none disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                Discount Type
              </label>
              <select
                value={newDiscountType}
                onChange={(e) => setNewDiscountType(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-bold text-sm text-slate-900 focus:border-purple-500 outline-none"
              >
                <option value="flat">Flat Discount (₹ OFF)</option>
                <option value="percent">Percentage (% OFF)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                {newDiscountType === 'percent' ? 'Discount % *' : 'Discount Amount (₹) *'}
              </label>
              <input
                type="number"
                min="1"
                max={newDiscountType === 'percent' ? 100 : 10000}
                required
                value={newDiscountValue}
                onChange={(e) => setNewDiscountValue(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-bold text-sm text-slate-900 focus:border-purple-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                Domain
              </label>
              <select
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-bold text-sm text-slate-900 focus:border-purple-500 outline-none"
              >
                {COUPON_DOMAINS.map((dm) => (
                  <option key={dm} value={dm}>
                    {dm === 'All' ? 'All Domains' : dm}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                Send Portal Credentials?
              </label>
              <select
                value={newSendCredentials ? 'yes' : 'no'}
                onChange={(e) => setNewSendCredentials(e.target.value === 'yes')}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-bold text-sm text-slate-900 focus:border-purple-500 outline-none"
              >
                <option value="yes">Yes — Send Login &amp; Password</option>
                <option value="no">No — Skip Credentials (Event Winner)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                Valid Until (Optional)
              </label>
              <input
                type="date"
                value={newValidUntil}
                onChange={(e) => setNewValidUntil(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-bold text-sm text-slate-900 focus:border-purple-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                Max People Limit (Optional)
              </label>
              <input
                type="number"
                min="1"
                value={newMaxUses}
                onChange={(e) => setNewMaxUses(e.target.value)}
                placeholder="Unlimited"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-bold text-sm text-slate-900 focus:border-purple-500 outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                Label / Note (Optional)
              </label>
              <input
                type="text"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="e.g. College Fest Winner / Event Offer"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-medium text-sm text-slate-900 focus:border-purple-500 outline-none"
              />
            </div>
          </div>

          {/* Optional Coupon Internship Dates (Admin Choose + Auto-Select) */}
          <div className="p-4 rounded-xl bg-white border border-purple-200/80 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-purple-900 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-purple-600" />
                Coupon Internship Start &amp; End Date (Optional)
              </span>
              {newStartDate && newEndDate && (
                <button
                  type="button"
                  onClick={() => {
                    setNewStartDate('');
                    setNewEndDate('');
                  }}
                  className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                >
                  Clear Dates
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[10px] font-extrabold text-slate-600 uppercase mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  value={newStartDate}
                  onChange={(e) => {
                    const st = e.target.value;
                    setNewStartDate(st);
                    if (st && newScheduleDays) {
                      const autoEnd = computeInclusiveEnd(st, newScheduleDays);
                      if (autoEnd) setNewEndDate(autoEnd);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-xs text-slate-900 focus:border-purple-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[10px] font-extrabold text-slate-600 uppercase mb-1">
                  Duration (Days)
                </label>
                <input
                  type="number"
                  min="1"
                  max="365"
                  value={newScheduleDays}
                  onChange={(e) => {
                    const days = e.target.value;
                    setNewScheduleDays(days);
                    if (newStartDate && days) {
                      const autoEnd = computeInclusiveEnd(newStartDate, days);
                      if (autoEnd) setNewEndDate(autoEnd);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-xs text-slate-900 focus:border-purple-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[10px] font-extrabold text-slate-600 uppercase mb-1">
                  End Date
                </label>
                <input
                  type="date"
                  value={newEndDate}
                  onChange={(e) => {
                    const ed = e.target.value;
                    setNewEndDate(ed);
                    const days = computeInclusiveDays(newStartDate, ed);
                    if (days) setNewScheduleDays(days);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-xs text-slate-900 focus:border-purple-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[10px] font-extrabold text-slate-600 uppercase mb-1">
                  Schedule Behavior
                </label>
                <select
                  value={newAutoSelectSchedule ? 'auto' : 'prefill'}
                  onChange={(e) => setNewAutoSelectSchedule(e.target.value === 'auto')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-xs text-slate-900 focus:border-purple-500 outline-none"
                >
                  <option value="auto">Auto-Choose &amp; Lock Dates</option>
                  <option value="prefill">Pre-fill (Student Can Edit)</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            {editingCouponCode && (
              <button
                type="button"
                onClick={resetCouponForm}
                className="px-4 py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
            >
              {editingCouponCode ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              {editingCouponCode ? 'Save Coupon Changes' : 'Add Coupon Code'}
            </button>
          </div>
        </form>

        {/* Coupons List */}
        <div className="overflow-x-auto rounded-2xl border border-slate-200">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-black uppercase tracking-wider text-slate-500">
                <th className="py-3.5 px-4">Code</th>
                <th className="py-3.5 px-4">Domain</th>
                <th className="py-3.5 px-4">Discount</th>
                <th className="py-3.5 px-4">Final Online Price</th>
                <th className="py-3.5 px-4">Validity</th>
                <th className="py-3.5 px-4">Usage Limit</th>
                <th className="py-3.5 px-4">Internship Dates</th>
                <th className="py-3.5 px-4">Portal Credentials</th>
                <th className="py-3.5 px-4">Note</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {coupons.length === 0 ? (
                <tr>
                  <td colSpan="11" className="py-10 text-center text-slate-400 font-semibold">
                    No coupon codes configured yet. Add one above!
                  </td>
                </tr>
              ) : (
                coupons.map((coupon) => {
                  const base = Number(onlinePrice) || 0;
                  const disc =
                    coupon.discountType === 'percent'
                      ? Math.round((base * coupon.discountValue) / 100)
                      : Math.min(base, coupon.discountValue);
                  const previewFinal = Math.max(0, base - disc);
                  const sendsCreds = coupon.sendCredentials !== false;
                  const usedCount = Number(coupon.usedCount) || 0;
                  const maxUses = Number(coupon.maxUses) || 0;
                  const limitReached = maxUses > 0 && usedCount >= maxUses;

                  return (
                    <tr key={coupon.code} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-4 font-mono font-black text-[#620866]">
                        {coupon.code}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-purple-50 text-purple-800 border border-purple-200 whitespace-nowrap">
                          {!coupon.domain || coupon.domain === 'All' ? 'All Domains' : coupon.domain}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-extrabold bg-orange-50 text-orange-700 border border-orange-200 whitespace-nowrap">
                          {coupon.discountType === 'percent'
                            ? `${coupon.discountValue}% OFF`
                            : `₹${coupon.discountValue} OFF`}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-bold text-slate-800 whitespace-nowrap">
                        ₹{base} → <span className="text-emerald-700 font-black">₹{previewFinal}</span>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-bold text-slate-700 whitespace-nowrap">
                        {coupon.validUntil ? (
                          <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                            Till {coupon.validUntil}
                          </span>
                        ) : (
                          <span className="text-slate-400">No Expiry</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-extrabold whitespace-nowrap">
                        <span
                          className={`px-2.5 py-1 rounded-full border ${
                            limitReached
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-slate-50 text-slate-700 border-slate-200'
                          }`}
                        >
                          {maxUses > 0 ? `${usedCount} / ${maxUses} used` : `${usedCount} / Unlimited`}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-[11px] font-bold whitespace-nowrap">
                        {coupon.internshipStartDate && coupon.internshipEndDate ? (
                          <div className="space-y-0.5">
                            <span className="text-slate-800 block">
                              {coupon.internshipStartDate} → {coupon.internshipEndDate}
                            </span>
                            <span className="inline-block px-2 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 text-[10px]">
                              {coupon.internshipDuration || ''} • {coupon.autoSelectSchedule ? 'Auto-Locked' : 'Pre-filled'}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400">Student Choice</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleCouponCredentials(coupon.code)}
                          disabled={saving}
                          title="Click to toggle whether portal credentials are emailed for this coupon"
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-extrabold border cursor-pointer transition-colors ${
                            sendsCreds
                              ? 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200'
                              : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                          }`}
                        >
                          {sendsCreds ? 'Send Credentials' : 'No Credentials'}
                        </button>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-500 font-medium">
                        {coupon.description || '—'}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-extrabold border ${
                            coupon.active
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-100 text-slate-500 border-slate-200'
                          }`}
                        >
                          {coupon.active ? 'Active' : 'Paused'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleStartEditCoupon(coupon)}
                            disabled={saving}
                            className="px-3 py-1.5 rounded-lg text-xs font-bold border bg-purple-50 hover:bg-purple-100 text-purple-700 border-purple-200 transition-colors cursor-pointer flex items-center gap-1"
                            title="Edit Coupon Details & Schedule"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleCoupon(coupon.code)}
                            disabled={saving}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer flex items-center gap-1 ${
                              coupon.active
                                ? 'bg-amber-50 hover:bg-amber-100 text-amber-700 border-amber-200'
                                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                            {coupon.active ? 'Pause' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCoupon(coupon.code)}
                            disabled={saving}
                            className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 cursor-pointer"
                            title="Delete Coupon"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default AdminPricingCoupons;
