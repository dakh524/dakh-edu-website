import { useState, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  User,
  Mail,
  Phone,
  Building2,
  Calendar,
  Wallet,
  TrendingUp,
  Users,
  CheckCircle2,
  Ban,
  Clock,
  RefreshCw,
  Loader2,
  AlertCircle,
  ExternalLink,
  CreditCard,
  ShieldCheck,
  History,
  X,
  IndianRupee,
  KeyRound,
  Copy,
  Check,
  Share2
} from 'lucide-react';
import { supabase } from '../lib/supabase';

const formatINR = (val) => `₹${Number(val || 0).toLocaleString('en-IN')}`;

const formatRoleLabel = (role) => {
  if (role === 'growth_manager') return 'Growth Manager';
  if (role === 'growth_associate') return 'Growth Associate';
  return 'Growth Partner';
};

const todayDateInput = () => new Date().toISOString().slice(0, 10);

const AdminPartnerDetail = ({ partnerId, onBack, onSelectPartner }) => {
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busyAction, setBusyAction] = useState(false);

  // Designation selector
  const [selectedRole, setSelectedRole] = useState('growth_partner');

  // Record Payment modal
  const [showPayModal, setShowPayModal] = useState(false);
  const [payForm, setPayForm] = useState({
    withdrawalId: '',
    amount: '',
    paymentMethod: 'UPI',
    utr: '',
    paymentDate: todayDateInput(),
    proofUrl: '',
    adminNote: ''
  });
  const [submittingPay, setSubmittingPay] = useState(false);

  // Set Temporary Password state (shown once to admin; never stored in plaintext)
  const [showTempPassBox, setShowTempPassBox] = useState(false);
  const [customTempPass, setCustomTempPass] = useState('');
  const [settingTempPass, setSettingTempPass] = useState(false);
  const [generatedTempPass, setGeneratedTempPass] = useState(null);
  const [copiedTempPass, setCopiedTempPass] = useState(false);

  const handleSetTemporaryPassword = async (e) => {
    e.preventDefault();
    if (!detail?.partner?.id) return;
    setError(null);
    setNotice(null);
    setSettingTempPass(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/issue-certificate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({
          action: 'growth_partner_set_temp_password',
          authUserId: detail.partner.id,
          temporaryPassword: customTempPass.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to set temporary password.');
      }
      setGeneratedTempPass(data.temporaryPassword);
      setCustomTempPass('');
      setNotice(data.message || 'Temporary password set successfully.');
    } catch (err) {
      setError(err.message || 'Failed to set temporary password.');
    } finally {
      setSettingTempPass(false);
    }
  };

  const handleCopyTempPass = async (val) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedTempPass(true);
      setTimeout(() => setCopiedTempPass(false), 2000);
    } catch {
      setError('Could not copy automatically. Please select and copy the password manually.');
    }
  };

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(
        `/api/issue-certificate?mode=growth_partner_detail&partnerId=${encodeURIComponent(partnerId)}`,
        {
          headers: { Authorization: `Bearer ${session?.access_token || ''}` }
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load partner details.');
      }
      setDetail(data);
      setSelectedRole(data.partner?.role || 'growth_partner');
    } catch (err) {
      setError(err.message || 'Could not load partner details.');
    } finally {
      setLoading(false);
    }
  }, [partnerId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const res = await fetch(
          `/api/issue-certificate?mode=growth_partner_detail&partnerId=${encodeURIComponent(partnerId)}`,
          {
            headers: { Authorization: `Bearer ${session?.access_token || ''}` }
          }
        );
        const data = await res.json().catch(() => ({}));
        if (!cancelled) {
          if (!res.ok || !data.success) {
            setError(data.error || 'Failed to load partner details.');
          } else {
            setDetail(data);
            setSelectedRole(data.partner?.role || 'growth_partner');
            setError(null);
          }
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not load partner details.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [partnerId]);

  const runAdminAction = async (payload, confirmMsg = null) => {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    setBusyAction(true);
    setError(null);
    setNotice(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/issue-certificate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Action failed.');
      }
      setNotice(data.message || 'Updated successfully.');
      await loadDetail();
    } catch (err) {
      setError(err.message || 'Action failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const openRecordPaymentModal = (presetWithdrawal = null) => {
    setError(null);
    setNotice(null);
    const available = detail?.earnings?.availableBalance || 0;
    setPayForm({
      withdrawalId: presetWithdrawal ? String(presetWithdrawal.id) : '',
      amount: presetWithdrawal
        ? String(presetWithdrawal.amount)
        : available >= 100
          ? String(available)
          : '',
      paymentMethod: 'UPI',
      utr: '',
      paymentDate: todayDateInput(),
      proofUrl: '',
      adminNote: ''
    });
    setShowPayModal(true);
  };

  const handleWithdrawalSelect = (withdrawalId) => {
    const matched = (detail?.pendingWithdrawals || []).find((w) => String(w.id) === String(withdrawalId));
    setPayForm((prev) => ({
      ...prev,
      withdrawalId,
      amount: matched ? String(matched.amount) : prev.amount
    }));
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    if (!detail?.partner?.dbId && !detail?.partner?.id) return;
    setSubmittingPay(true);
    setError(null);
    setNotice(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/issue-certificate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({
          action: 'growth_hub_record_payment',
          partnerId: detail.partner.dbId || detail.partner.id,
          amount: Number(payForm.amount),
          paymentMethod: payForm.paymentMethod,
          utr: payForm.utr.trim(),
          paymentDate: payForm.paymentDate ? new Date(`${payForm.paymentDate}T12:00:00Z`).toISOString() : null,
          proofUrl: payForm.proofUrl.trim(),
          adminNote: payForm.adminNote.trim(),
          withdrawalId: payForm.withdrawalId || null
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not record payment.');
      }
      setShowPayModal(false);
      setNotice(data.message || 'Payment recorded successfully.');
      await loadDetail();
    } catch (err) {
      setError(err.message || 'Failed to record payment.');
    } finally {
      setSubmittingPay(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/90 p-12 flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-purple-700" />
        <span className="text-xs font-semibold">Loading partner profile &amp; ledger...</span>
      </div>
    );
  }

  if (!detail?.partner) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/90 p-8 space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-purple-700 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Partner Management
        </button>
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-semibold">
          {error || 'Partner record not found.'}
        </div>
      </div>
    );
  }

  const { partner, performance, network, earnings, paymentHistory, pendingWithdrawals, auditLogs } = detail;
  const isPending = partner.status === 'Pending';
  const isApproved = partner.status === 'Approved';
  const isSuspended = partner.status === 'Suspended';
  const hasEligibleBalance = (earnings?.eligibleForPayout || 0) >= 100;

  return (
    <div className="space-y-6">
      {/* Top Bar: Back + Header + Record Payment CTA */}
      <section className="bg-white rounded-2xl border border-slate-200/90 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Partner Management
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openRecordPaymentModal(pendingWithdrawals?.[0] || null)}
              disabled={!partner.dbId}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors"
            >
              <CreditCard className="w-3.5 h-3.5" />
              Record Payment
            </button>
            <button
              type="button"
              onClick={loadDetail}
              disabled={loading || busyAction}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-2 border-t border-slate-100">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-2xl font-extrabold text-slate-950 tracking-tight">{partner.fullName}</h1>
              <span className="px-2.5 py-0.5 rounded-md bg-purple-100 text-purple-800 text-xs font-bold">
                {formatRoleLabel(partner.role)}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold ${
                  isPending
                    ? 'bg-amber-100 text-amber-800'
                    : isSuspended
                      ? 'bg-rose-100 text-rose-800'
                      : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {isPending ? <Clock className="w-3 h-3" /> : isSuspended ? <Ban className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
                {partner.status}
              </span>
              {partner.partnerCode && (
                <span className="font-mono text-xs font-bold text-slate-700 bg-slate-100 px-2.5 py-0.5 rounded">
                  {partner.partnerCode}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Joined {partner.createdAt ? new Date(partner.createdAt).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '—'}
              {partner.parentPartner ? ` • Team of ${partner.parentPartner.fullName} (${partner.parentPartner.partnerCode})` : ''}
              {partner.manager ? ` • Manager: ${partner.manager.fullName}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-3 text-right">
            <div className="px-4 py-2 rounded-xl bg-purple-50 border border-purple-200/70">
              <div className="text-[11px] font-semibold text-purple-700">Available Balance</div>
              <div className="text-lg font-black text-purple-950">{formatINR(earnings.availableBalance)}</div>
            </div>
            {earnings.reservedWithdrawalAmount > 0 && (
              <div className="px-4 py-2 rounded-xl bg-amber-50 border border-amber-200/70">
                <div className="text-[11px] font-semibold text-amber-800">Pending Payout</div>
                <div className="text-lg font-black text-amber-950">{formatINR(earnings.reservedWithdrawalAmount)}</div>
              </div>
            )}
          </div>
        </div>
      </section>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* 1. PROFILE + 6. ADMIN ACTIONS */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 p-6 space-y-4">
          <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
            <User className="w-4 h-4 text-purple-700" />
            1. Partner Profile
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Full Name</span>
              <span className="font-bold text-slate-900">{partner.fullName}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Email Address</span>
              <span className="font-bold text-slate-900 inline-flex items-center gap-1 break-all">
                <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                {partner.email}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Mobile Number</span>
              <span className="font-bold text-slate-900 inline-flex items-center gap-1">
                <Phone className="w-3 h-3 text-slate-400" />
                {partner.phone || '—'}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">College / Institution</span>
              <span className="font-bold text-slate-900 inline-flex items-center gap-1">
                <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                {partner.college || '—'}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Partner ID &amp; Invite Code</span>
              <span className="font-mono font-bold text-slate-900">
                {partner.partnerCode || '—'}
                {partner.teamInviteCode ? ` • ${partner.teamInviteCode}` : ''}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Registered UPI Details</span>
              <span className="font-mono font-bold text-purple-800">{partner.upiId || 'Not configured'}</span>
            </div>
          </div>

          {/* Temporary Password Reset (Partner changes it upon next login) */}
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-purple-700" />
                <div>
                  <div className="text-xs font-extrabold text-slate-900">Temporary Password Access</div>
                  <div className="text-[11px] text-slate-500">
                    Set a one-time temporary password; partner will be prompted to set their own new password after login.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowTempPassBox((v) => !v);
                  setGeneratedTempPass(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 text-xs font-bold cursor-pointer transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {showTempPassBox ? 'Close' : 'Set Temporary Password'}
              </button>
            </div>

            {showTempPassBox && (
              <form
                onSubmit={handleSetTemporaryPassword}
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-3"
              >
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={customTempPass}
                    onChange={(e) => setCustomTempPass(e.target.value)}
                    placeholder="Leave blank to auto-generate (or type 8+ chars)"
                    className="flex-1 px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs font-mono focus:border-purple-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={settingTempPass}
                    className="px-4 py-2 rounded-lg bg-[#6d28d9] hover:bg-[#5b21b6] text-white text-xs font-bold cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {settingTempPass ? 'Setting...' : customTempPass.trim() ? 'Set Password' : 'Auto-Generate & Set'}
                  </button>
                </div>

                {generatedTempPass && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                    <div className="text-[11px] font-bold text-emerald-900">
                      Temporary Password (shown once — never stored in plaintext):
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code className="px-3 py-1.5 rounded-lg bg-white border border-emerald-300 font-mono text-sm font-black text-slate-950 select-all">
                        {generatedTempPass}
                      </code>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleCopyTempPass(generatedTempPass)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 text-xs font-bold cursor-pointer"
                        >
                          {copiedTempPass ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedTempPass ? 'Copied' : 'Copy'}
                        </button>
                        <a
                          href={`https://wa.me/${String(partner.phone || '').replace(/\D/g, '')}?text=${encodeURIComponent(
                            `Hi ${partner.fullName},\n\nYour temporary DAKH Workspace login password has been set:\nLogin URL: https://www.dakhedusolutions.in/workspace\nEmail: ${partner.email}\nTemporary Password: ${generatedTempPass}\n\nAfter logging in, please set your own new password.`
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          WhatsApp
                        </a>
                      </div>
                    </div>
                  </div>
                )}
              </form>
            )}
          </div>
        </div>

        {/* 6. Admin Actions */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 p-6 space-y-4">
          <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-purple-700" />
            6. Admin Actions
          </h2>

          <div className="flex flex-wrap gap-2">
            {(isPending || isSuspended) && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => runAdminAction({ action: 'growth_partner_approve', authUserId: partner.id })}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {isSuspended ? 'Reactivate Account' : 'Approve Account'}
              </button>
            )}
            {isApproved && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() =>
                  runAdminAction(
                    { action: 'growth_partner_suspend', authUserId: partner.id },
                    `Suspend ${partner.fullName}? Workspace access will be revoked immediately.`
                  )
                }
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white border border-amber-200 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <Ban className="w-4 h-4" />
                Suspend Account
              </button>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <label className="block text-xs font-bold text-slate-700">Manage Designation</label>
            <div className="flex gap-2">
              <select
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value)}
                disabled={busyAction}
                className="flex-1 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800"
              >
                <option value="growth_associate">Growth Associate</option>
                <option value="growth_partner">Growth Partner</option>
                <option value="growth_manager">Growth Manager</option>
              </select>
              <button
                type="button"
                disabled={busyAction || selectedRole === partner.role}
                onClick={() =>
                  runAdminAction(
                    {
                      action: 'growth_hub_update_designation',
                      partnerAuthId: partner.id,
                      targetRole: selectedRole
                    },
                    `Change ${partner.fullName}'s designation to ${formatRoleLabel(selectedRole)}? Historical earnings and referrals will be preserved.`
                  )
                }
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-purple-800 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
              >
                Update
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Updates the existing Supabase Auth account role and preserves all referral &amp; payout records.
            </p>
          </div>
        </div>
      </section>

      {/* 2. PERFORMANCE & 4. EARNINGS */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 2. Performance */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-6 space-y-4">
          <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-purple-700" />
            2. Performance
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">Direct Referrals</div>
              <div className="text-xl font-black text-slate-950 mt-1">{performance.directReferrals}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">Team Referrals</div>
              <div className="text-xl font-black text-slate-950 mt-1">{performance.teamReferrals}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">Conversion Rate</div>
              <div className="text-xl font-black text-purple-800 mt-1">{performance.conversionRate}%</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">Verified Registrations</div>
              <div className="text-xl font-black text-emerald-700 mt-1">{performance.verifiedRegistrations}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">Pending Registrations</div>
              <div className="text-xl font-black text-amber-700 mt-1">{performance.pendingRegistrations}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">Total Tracked</div>
              <div className="text-xl font-black text-slate-800 mt-1">{performance.totalRegistrations}</div>
            </div>
          </div>
        </div>

        {/* 4. Earnings */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
              <Wallet className="w-4 h-4 text-purple-700" />
              4. Earnings &amp; Wallet Ledger
            </h2>
            <span className="text-[11px] font-semibold text-slate-500">Min ₹100 • Weekly Payouts</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">Direct Commission</div>
              <div className="text-xl font-black text-slate-950 mt-1">
                {formatINR(partner.role === 'growth_associate' ? earnings.associateEarnings : earnings.directEarnings)}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">Team Commission</div>
              <div className="text-xl font-black text-slate-950 mt-1">{formatINR(earnings.teamEarnings)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">Lifetime Earnings</div>
              <div className="text-xl font-black text-emerald-700 mt-1">{formatINR(earnings.lifetimeEarnings)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-purple-50/70 border border-purple-200/70">
              <div className="text-[11px] font-semibold text-purple-700">Available Balance</div>
              <div className="text-xl font-black text-purple-950 mt-1">{formatINR(earnings.availableBalance)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">Total Withdrawn</div>
              <div className="text-xl font-black text-slate-900 mt-1">{formatINR(earnings.totalWithdrawn)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">Reserved Pending</div>
              <div className="text-xl font-black text-amber-700 mt-1">{formatINR(earnings.reservedWithdrawalAmount)}</div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. GROWTH NETWORK */}
      <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100">
          <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
            <Users className="w-4 h-4 text-purple-700" />
            3. Growth Network &amp; Team Hierarchy
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Associates, team reporting hierarchy, and individual referral performance.
          </p>
        </div>

        <div className="p-6">
          {partner.role === 'growth_manager' ? (
            (network.managedPartners || []).length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">No Growth Partners assigned under this manager yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500">
                      <th className="py-2 pr-4">Assigned Growth Partner</th>
                      <th className="py-2 pr-4">Partner ID</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 text-right">Associates</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {network.managedPartners.map((mp) => (
                      <tr
                        key={mp.dbId}
                        onClick={() => onSelectPartner && onSelectPartner(mp.id)}
                        className="hover:bg-purple-50/50 cursor-pointer"
                      >
                        <td className="py-2.5 pr-4 font-bold text-slate-900">{mp.fullName}</td>
                        <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">{mp.partnerCode}</td>
                        <td className="py-2.5 pr-4">{mp.status}</td>
                        <td className="py-2.5 text-right font-bold text-slate-900">{mp.associatesCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : partner.role === 'growth_associate' ? (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 text-xs flex items-center justify-between gap-3">
              <div>
                <div className="font-bold text-slate-900">Assigned Growth Partner</div>
                <div className="text-slate-600 mt-0.5">
                  {partner.parentPartner
                    ? `${partner.parentPartner.fullName} (${partner.parentPartner.partnerCode})`
                    : 'No parent partner assigned'}
                </div>
              </div>
              {partner.parentPartner && onSelectPartner && (
                <button
                  type="button"
                  onClick={() => onSelectPartner(partner.parentPartner.id)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-purple-300 text-purple-800 font-bold cursor-pointer"
                >
                  View Partner
                </button>
              )}
            </div>
          ) : (network.associates || []).length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6">
              No Growth Associates have joined under this partner&apos;s team invite code yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500">
                    <th className="py-2 pr-4">Associate</th>
                    <th className="py-2 pr-4">Code</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4 text-right">Verified</th>
                    <th className="py-2 pr-4 text-right">Pending</th>
                    <th className="py-2 text-right">Partner ₹30 Earnings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {network.associates.map((a) => (
                    <tr
                      key={a.dbId}
                      onClick={() => onSelectPartner && onSelectPartner(a.id)}
                      className="hover:bg-purple-50/50 cursor-pointer"
                    >
                      <td className="py-2.5 pr-4">
                        <div className="font-bold text-slate-900">{a.fullName}</div>
                        <div className="text-[11px] text-slate-500">{a.college || a.email}</div>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">{a.partnerCode || '—'}</td>
                      <td className="py-2.5 pr-4">{a.status}</td>
                      <td className="py-2.5 pr-4 text-right font-bold text-slate-900">{a.verifiedReferrals}</td>
                      <td className="py-2.5 pr-4 text-right text-slate-600">{a.pendingReferrals}</td>
                      <td className="py-2.5 text-right font-extrabold text-emerald-700">
                        {formatINR(a.partnerTeamEarnings)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 5. PAYMENT HISTORY */}
      <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
              <IndianRupee className="w-4 h-4 text-purple-700" />
              5. Payment &amp; Payout History ({paymentHistory.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Immutable record of UPI / Bank Transfer payouts and withdrawal requests synced directly to the partner dashboard.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openRecordPaymentModal(pendingWithdrawals?.[0] || null)}
            disabled={!partner.dbId}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 text-white text-xs font-bold shrink-0 cursor-pointer"
          >
            <CreditCard className="w-3.5 h-3.5" />
            Record Payment
          </button>
        </div>

        <div className="p-6">
          {paymentHistory.length === 0 ? (
            <div className="py-8 text-center text-slate-500">
              <Wallet className="w-7 h-7 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-700">No payments or withdrawal requests yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Completed UPI or bank transfer payouts recorded by Admin will appear here and in the partner&apos;s wallet.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500">
                    <th className="py-2.5 pr-4">Amount</th>
                    <th className="py-2.5 pr-4">Payment Date</th>
                    <th className="py-2.5 pr-4">Method</th>
                    <th className="py-2.5 pr-4">Transaction Reference (UTR)</th>
                    <th className="py-2.5 pr-4">Proof &amp; Notes</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paymentHistory.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-4 font-black text-slate-950">{formatINR(p.amount)}</td>
                      <td className="py-3 pr-4 text-xs text-slate-600">
                        {p.paymentDate
                          ? new Date(p.paymentDate).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
                          : '—'}
                      </td>
                      <td className="py-3 pr-4 text-xs font-semibold text-slate-700">
                        {p.paymentMethod}
                        {p.upiId && <div className="text-[11px] font-mono text-slate-400">{p.upiId}</div>}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs font-bold text-slate-800">
                        {p.utr || '—'}
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600 max-w-[220px]">
                        {p.proofUrl ? (
                          <a
                            href={p.proofUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-purple-700 font-bold hover:underline"
                          >
                            View Proof <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span className="text-slate-400">No proof URL</span>
                        )}
                        {p.adminNote && <div className="text-[11px] text-slate-500 mt-0.5 truncate">{p.adminNote}</div>}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            p.status === 'Paid'
                              ? 'bg-emerald-100 text-emerald-800'
                              : p.status === 'Pending'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="py-3 text-right">
                        {p.status === 'Pending' ? (
                          <button
                            type="button"
                            onClick={() => openRecordPaymentModal(p)}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                          >
                            Reconcile &amp; Pay
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">{p.processedBy || 'Recorded'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Immutable Audit History */}
      <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100">
          <h2 className="text-sm font-extrabold text-slate-950 flex items-center gap-2">
            <History className="w-4 h-4 text-purple-700" />
            Immutable Payment &amp; Admin Audit History ({(auditLogs || []).length})
          </h2>
        </div>
        <div className="p-6">
          {(auditLogs || []).length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-4">No audit events recorded for this partner yet.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-extrabold text-slate-900">{log.action}</span>
                    <span className="ml-2 text-slate-500">by {log.actor_email}</span>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {new Date(log.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* RECORD PAYMENT MODAL */}
      {showPayModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-slate-950">Record External Payment</h3>
                <p className="text-xs text-slate-500">
                  {partner.fullName} • {partner.upiId || 'No UPI saved'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPayModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleRecordPayment} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-purple-50 border border-purple-200/80">
                  <span className="text-purple-700 font-semibold block">Available Balance</span>
                  <span className="text-base font-black text-purple-950">{formatINR(earnings.availableBalance)}</span>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200/80">
                  <span className="text-amber-800 font-semibold block">Pending Withdrawal</span>
                  <span className="text-base font-black text-amber-950">
                    {formatINR(earnings.reservedWithdrawalAmount)}
                  </span>
                </div>
              </div>

              {pendingWithdrawals.length > 0 && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Reconcile Pending Withdrawal Request (Optional)
                  </label>
                  <select
                    value={payForm.withdrawalId}
                    onChange={(e) => handleWithdrawalSelect(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800"
                  >
                    <option value="">Direct payout from Available Balance</option>
                    {pendingWithdrawals.map((w) => (
                      <option key={w.id} value={w.id}>
                        {formatINR(w.amount)} → {w.upiId} (Requested{' '}
                        {new Date(w.requestedAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Payment Amount (₹)</label>
                  <input
                    type="number"
                    min="100"
                    step="0.01"
                    required
                    value={payForm.amount}
                    onChange={(e) => setPayForm((p) => ({ ...p, amount: e.target.value }))}
                    placeholder="Min ₹100"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-bold focus:bg-white focus:border-purple-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Payment Method</label>
                  <select
                    value={payForm.paymentMethod}
                    onChange={(e) => setPayForm((p) => ({ ...p, paymentMethod: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-semibold"
                  >
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">UTR / Transaction Reference</label>
                  <input
                    type="text"
                    required
                    minLength={4}
                    value={payForm.utr}
                    onChange={(e) => setPayForm((p) => ({ ...p, utr: e.target.value }))}
                    placeholder="e.g. 421987654321"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-mono focus:bg-white focus:border-purple-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Payment Date</label>
                  <div className="relative">
                    <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="date"
                      required
                      value={payForm.paymentDate}
                      onChange={(e) => setPayForm((p) => ({ ...p, paymentDate: e.target.value }))}
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Payment Proof URL <span className="font-normal text-slate-400">(Optional https:// link)</span>
                </label>
                <input
                  type="url"
                  value={payForm.proofUrl}
                  onChange={(e) => setPayForm((p) => ({ ...p, proofUrl: e.target.value }))}
                  placeholder="https://drive.google.com/..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-purple-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Admin Notes (Optional)</label>
                <textarea
                  rows={2}
                  value={payForm.adminNote}
                  onChange={(e) => setPayForm((p) => ({ ...p, adminNote: e.target.value }))}
                  placeholder="Weekly payout settlement note..."
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-purple-600 focus:outline-none"
                />
              </div>

              {!hasEligibleBalance && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
                  Partner currently has less than ₹100 eligible balance ({formatINR(earnings.eligibleForPayout)}). Minimum payout policy is ₹100.
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowPayModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPay || !hasEligibleBalance}
                  className="px-5 py-2.5 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {submittingPay ? 'Recording...' : 'Confirm & Record Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminPartnerDetail;
