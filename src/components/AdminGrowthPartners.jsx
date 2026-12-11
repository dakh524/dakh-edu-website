import { useState, useEffect, useCallback } from 'react';
import {
  Handshake,
  RefreshCw,
  Search,
  CheckCircle2,
  Trash2,
  Loader2,
  Clock,
  Phone,
  Mail,
  Building2,
  AlertCircle,
  Ban,
  Wallet,
  Megaphone,
  RotateCcw,
  Download,
  Users,
  FileCheck2,
  Award,
  History
} from 'lucide-react';
import { supabase } from '../lib/supabase';

import AdminPartnerDetail from './AdminPartnerDetail';

const formatINR = (val) => `₹${Number(val || 0).toLocaleString('en-IN')}`;

const AdminGrowthPartners = ({ onSelectPartner } = {}) => {
  const [internalPartnerId, setInternalPartnerId] = useState(null);
  const [subTab, setSubTab] = useState('partners'); // 'partners' | 'promotions' | 'referrals' | 'withdrawals' | 'claims' | 'campaigns' | 'audit'
  const [overview, setOverview] = useState({
    migrationRequired: false,
    partners: [],
    attributions: [],
    withdrawals: [],
    claims: [],
    campaigns: [],
    promotions: [],
    auditLogs: [],
    networkSettings: {
      min_referrals_for_partner: 5,
      min_referrals_for_manager: 25,
      min_active_associates_for_manager: 3,
      compensation_live_enabled: true
    }
  });
  const [settingsForm, setSettingsForm] = useState({
    minReferralsForPartner: 5,
    minReferralsForManager: 25,
    minActiveAssociatesForManager: 3,
    compensationLiveEnabled: true
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [busyId, setBusyId] = useState(null);

  // Campaign editor state
  const [campaignForm, setCampaignForm] = useState({
    id: null,
    name: '',
    description: '',
    programFee: 399,
    directCommission: 100,
    associateCommission: 70,
    teamCommission: 30,
    status: 'Active'
  });

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Admin session expired. Please sign in again.');

      const res = await fetch('/api/issue-certificate?mode=growth_hub_admin_overview', {
        method: 'GET',
        headers: { Authorization: `Bearer ${session.access_token}` }
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load Growth Hub overview.');

      setOverview({
        migrationRequired: Boolean(data.migrationRequired),
        partners: data.partners || [],
        attributions: data.attributions || [],
        withdrawals: data.withdrawals || [],
        claims: data.claims || [],
        campaigns: data.campaigns || [],
        promotions: data.promotions || [],
        auditLogs: data.auditLogs || [],
        networkSettings: data.networkSettings || overview.networkSettings
      });
      if (data.networkSettings) {
        setSettingsForm({
          minReferralsForPartner: data.networkSettings.min_referrals_for_partner ?? 5,
          minReferralsForManager: data.networkSettings.min_referrals_for_manager ?? 25,
          minActiveAssociatesForManager: data.networkSettings.min_active_associates_for_manager ?? 3,
          compensationLiveEnabled: data.networkSettings.compensation_live_enabled !== false
        });
      }
    } catch (err) {
      setError(err.message || 'Could not load Growth Partners data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) throw new Error('Admin session expired. Please sign in again.');
        const res = await fetch('/api/issue-certificate?mode=growth_hub_admin_overview', {
          method: 'GET',
          headers: { Authorization: `Bearer ${session.access_token}` }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load Growth Hub overview.');
        if (!cancelled) {
          setOverview({
            migrationRequired: Boolean(data.migrationRequired),
            partners: data.partners || [],
            attributions: data.attributions || [],
            withdrawals: data.withdrawals || [],
            claims: data.claims || [],
            campaigns: data.campaigns || [],
            promotions: data.promotions || [],
            auditLogs: data.auditLogs || [],
            networkSettings: data.networkSettings || {
              min_referrals_for_partner: 5,
              min_referrals_for_manager: 25,
              min_active_associates_for_manager: 3,
              compensation_live_enabled: true
            }
          });
          if (data.networkSettings) {
            setSettingsForm({
              minReferralsForPartner: data.networkSettings.min_referrals_for_partner ?? 5,
              minReferralsForManager: data.networkSettings.min_referrals_for_manager ?? 25,
              minActiveAssociatesForManager: data.networkSettings.min_active_associates_for_manager ?? 3,
              compensationLiveEnabled: data.networkSettings.compensation_live_enabled !== false
            });
          }
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not load Growth Partners.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const callAdminAction = async (payload, busyKey) => {
    setBusyId(busyKey);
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
      if (!res.ok || !data.success) throw new Error(data.error || 'Action failed.');
      setNotice(data.message || 'Updated successfully.');
      await loadOverview();
      return true;
    } catch (err) {
      setError(err.message || 'Action failed.');
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const handleExportReferralsCsv = () => {
    const rows = overview.attributions || [];
    const header = ['Student Name', 'Student Email', 'Domain', 'Fee', 'Referral Code', 'Type', 'Status', 'Created At'];
    const csvLines = [
      header.join(','),
      ...rows.map((r) =>
        [
          `"${(r.registrations?.full_name || '').replace(/"/g, '""')}"`,
          `"${(r.registrations?.email || '').replace(/"/g, '""')}"`,
          `"${(r.registrations?.domain || '').replace(/"/g, '""')}"`,
          `"${(r.registrations?.plan_price || r.program_fee || '').toString().replace(/"/g, '""')}"`,
          `"${r.referral_code || ''}"`,
          `"${r.referral_type || ''}"`,
          `"${r.status || ''}"`,
          `"${r.created_at || ''}"`
        ].join(',')
      )
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `DAKH_Growth_Referrals_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCampaignSubmit = async (e) => {
    e.preventDefault();
    const ok = await callAdminAction(
      {
        action: 'growth_hub_campaign_save',
        ...campaignForm
      },
      'campaign-save'
    );
    if (ok) {
      setCampaignForm({
        id: null,
        name: '',
        description: '',
        programFee: 399,
        directCommission: 100,
        associateCommission: 70,
        teamCommission: 30,
        status: 'Active'
      });
    }
  };

  const partners = overview.partners || [];
  const approvedManagers = partners.filter((p) => p.role === 'growth_manager' && p.status === 'Approved' && p.dbId);
  const pendingPartners = partners.filter((p) => p.status === 'Pending').length;
  const approvedPartners = partners.filter((p) => p.status === 'Approved').length;
  const pendingPromotions = (overview.promotions || []).filter((pr) => pr.status === 'Pending').length;
  const pendingWithdrawals = (overview.withdrawals || []).filter((w) => w.status === 'Pending').length;
  const pendingClaims = (overview.claims || []).filter((c) => c.status === 'Pending').length;

  const filteredPartners = partners.filter((p) => {
    if (statusFilter !== 'all' && p.status !== statusFilter) return false;
    if (roleFilter !== 'all' && p.role !== roleFilter) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      String(p.fullName || '').toLowerCase().includes(q) ||
      String(p.email || '').toLowerCase().includes(q) ||
      String(p.college || '').toLowerCase().includes(q) ||
      String(p.phone || '').toLowerCase().includes(q) ||
      String(p.partnerCode || '').toLowerCase().includes(q)
    );
  });

  const openPartnerDetail = (id) => {
    if (typeof onSelectPartner === 'function') {
      onSelectPartner(id);
    } else {
      setInternalPartnerId(id);
    }
  };

  if (internalPartnerId) {
    return (
      <AdminPartnerDetail
        partnerId={internalPartnerId}
        onBack={() => {
          setInternalPartnerId(null);
          loadOverview();
        }}
        onSelectPartner={(id) => setInternalPartnerId(id)}
      />
    );
  }

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
            <Handshake className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-black text-slate-900 tracking-tight">
              Growth Partners &amp; Hub Management
            </h2>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Manage Partners, Associates, referrals, commissions, UPI withdrawals, missing claims, and campaigns.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={loadOverview}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Sub-Navigation */}
      <div className="px-6 pt-3 bg-slate-50/70 border-b border-slate-200 flex items-center gap-2 overflow-x-auto">
        {[
          { id: 'partners', label: `Network (${partners.length})`, icon: Users },
          { id: 'promotions', label: `Promotions${pendingPromotions ? ` (${pendingPromotions})` : ''}`, icon: Award },
          { id: 'referrals', label: `Referrals (${overview.attributions.length})`, icon: FileCheck2 },
          { id: 'withdrawals', label: `Withdrawals${pendingWithdrawals ? ` (${pendingWithdrawals})` : ''}`, icon: Wallet },
          { id: 'claims', label: `Claims${pendingClaims ? ` (${pendingClaims})` : ''}`, icon: AlertCircle },
          { id: 'campaigns', label: `Campaigns (${overview.campaigns.length})`, icon: Megaphone },
          { id: 'audit', label: `Audit (${(overview.auditLogs || []).length})`, icon: History }
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'border-purple-600 text-purple-800 bg-white rounded-t-xl'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Alerts */}
      {(error || notice || overview.migrationRequired) && (
        <div className="px-6 pt-4 space-y-2">
          {overview.migrationRequired && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
              Run <code className="font-mono">supabase-growth-hub-2026.sql</code> in Supabase SQL Editor to activate ledger, withdrawals, claims, and campaign tables.
            </div>
          )}
          {error && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}
        </div>
      )}

      {/* TAB 1: PARTNERS & ASSOCIATES */}
      {subTab === 'partners' && (
        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-xs font-bold text-slate-500">Total Accounts</div>
              <div className="text-xl font-black text-slate-900 mt-0.5">{partners.length}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200">
              <div className="text-xs font-bold text-amber-800">Pending Approval</div>
              <div className="text-xl font-black text-amber-900 mt-0.5">{pendingPartners}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
              <div className="text-xs font-bold text-emerald-700">Approved Active</div>
              <div className="text-xl font-black text-emerald-900 mt-0.5">{approvedPartners}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-purple-50/70 border border-purple-200">
              <div className="text-xs font-bold text-purple-700">Associates</div>
              <div className="text-xl font-black text-purple-900 mt-0.5">
                {partners.filter((p) => p.role === 'growth_associate').length}
              </div>
            </div>
          </div>

          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, code, college, mobile, or email..."
                className="w-full pl-10 pr-4 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:outline-none focus:border-purple-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700"
              >
                <option value="all">All Roles</option>
                <option value="growth_manager">Growth Managers</option>
                <option value="growth_partner">Growth Partners</option>
                <option value="growth_associate">Growth Associates</option>
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700"
              >
                <option value="all">All Status</option>
                <option value="Pending">Pending</option>
                <option value="Approved">Approved</option>
                <option value="Suspended">Suspended</option>
              </select>
            </div>
          </div>

          {loading && partners.length === 0 ? (
            <div className="py-10 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-purple-600" />
            </div>
          ) : filteredPartners.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">No matching partners or associates found.</p>
          ) : (
            <div className="space-y-3">
              {filteredPartners.map((partner) => {
                const isPending = partner.status === 'Pending';
                const isSuspended = partner.status === 'Suspended';
                const isApproved = partner.status === 'Approved';
                const isBusy = busyId === partner.id;
                const isAssoc = partner.role === 'growth_associate';
                const isMgr = partner.role === 'growth_manager';

                return (
                  <div
                    key={partner.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openPartnerDetail(partner.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openPartnerDetail(partner.id);
                      }
                    }}
                    className="p-4 rounded-2xl border border-slate-200 hover:border-purple-300 hover:shadow-sm bg-white flex flex-col lg:flex-row lg:items-center justify-between gap-4 cursor-pointer transition-all"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm sm:text-base font-extrabold text-slate-900">{partner.fullName}</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            isMgr
                              ? 'bg-indigo-100 text-indigo-800'
                              : isAssoc
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-purple-100 text-purple-800'
                          }`}
                        >
                          {isMgr ? 'Growth Manager' : isAssoc ? 'Associate' : 'Growth Partner'}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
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
                          <span className="font-mono text-[11px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                            {partner.partnerCode}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="w-3.5 h-3.5 text-slate-400" />
                          {partner.college}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3.5 h-3.5 text-slate-400" />
                          {partner.phone}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Mail className="w-3.5 h-3.5 text-slate-400" />
                          {partner.email}
                        </span>
                        {partner.parentPartnerName && (
                          <span className="text-purple-700 font-semibold">
                            Team of: {partner.parentPartnerName}
                          </span>
                        )}
                        {partner.managerName && (
                          <span className="text-indigo-700 font-semibold">
                            Manager: {partner.managerName}
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-2 shrink-0 flex-wrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openPartnerDetail(partner.id)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200/70 text-xs font-bold cursor-pointer"
                      >
                        View Details
                      </button>
                      {!isAssoc && !isMgr && isApproved && partner.dbId && approvedManagers.length > 0 && (
                        <select
                          value={partner.managerId || ''}
                          onChange={(e) =>
                            callAdminAction(
                              {
                                action: 'growth_network_assign_manager',
                                partnerDbId: partner.dbId,
                                managerDbId: e.target.value || null
                              },
                              partner.id
                            )
                          }
                          disabled={isBusy}
                          className="px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700"
                          title="Assign Growth Manager"
                        >
                          <option value="">No Manager</option>
                          {approvedManagers.map((m) => (
                            <option key={m.dbId} value={m.dbId}>
                              Mgr: {m.fullName}
                            </option>
                          ))}
                        </select>
                      )}
                      {(isPending || isSuspended) && (
                        <button
                          type="button"
                          onClick={() => callAdminAction({ action: 'growth_partner_approve', authUserId: partner.id }, partner.id)}
                          disabled={isBusy}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                          {isSuspended ? 'Reactivate' : 'Approve'}
                        </button>
                      )}
                      {isApproved && (
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Suspend ${partner.fullName}? Workspace access will be revoked immediately.`)) {
                              callAdminAction({ action: 'growth_partner_suspend', authUserId: partner.id }, partner.id);
                            }
                          }}
                          disabled={isBusy}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white border border-amber-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          Suspend
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Remove ${partner.fullName} (${partner.email})? Historical referral & earnings records will be preserved.`)) {
                            callAdminAction({ action: 'growth_partner_remove', authUserId: partner.id }, partner.id);
                          }
                        }}
                        disabled={isBusy}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 1.5: PROMOTION REQUESTS & CONFIGURABLE CRITERIA */}
      {subTab === 'promotions' && (
        <div className="p-6 space-y-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              callAdminAction({ action: 'growth_network_settings_save', ...settingsForm }, 'settings-save');
            }}
            className="p-5 rounded-2xl bg-slate-50 border border-slate-200 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Min Referrals (Associate → Partner)
              </label>
              <input
                type="number"
                min={0}
                value={settingsForm.minReferralsForPartner}
                onChange={(e) => setSettingsForm((s) => ({ ...s, minReferralsForPartner: Number(e.target.value) }))}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Min Referrals (Partner → Manager)
              </label>
              <input
                type="number"
                min={0}
                value={settingsForm.minReferralsForManager}
                onChange={(e) => setSettingsForm((s) => ({ ...s, minReferralsForManager: Number(e.target.value) }))}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Min Active Associates (Manager)
              </label>
              <input
                type="number"
                min={0}
                value={settingsForm.minActiveAssociatesForManager}
                onChange={(e) => setSettingsForm((s) => ({ ...s, minActiveAssociatesForManager: Number(e.target.value) }))}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold"
              />
            </div>
            <button
              type="submit"
              disabled={busyId === 'settings-save'}
              className="py-2.5 px-4 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold cursor-pointer"
            >
              {busyId === 'settings-save' ? 'Saving...' : 'Save Eligibility Rules'}
            </button>
          </form>

          {(overview.promotions || []).length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">No promotion requests submitted yet.</p>
          ) : (
            <div className="space-y-3">
              {overview.promotions.map((pr) => (
                <div
                  key={pr.id}
                  className="p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold text-slate-900 text-sm">
                        {pr.growth_partners?.full_name || 'Applicant'}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 font-bold capitalize">
                        {(pr.from_role || '').replace('_', ' ')} → {(pr.requested_role || '').replace('_', ' ')}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold ${
                          pr.status === 'Approved'
                            ? 'bg-emerald-100 text-emerald-800'
                            : pr.status === 'Pending'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {pr.status}
                      </span>
                    </div>
                    <div className="text-slate-600">
                      Verified Referrals: <strong>{pr.verified_referrals_snapshot}</strong> • Active Associates:{' '}
                      <strong>{pr.active_associates_snapshot}</strong>
                    </div>
                    {pr.statement && <div className="text-slate-500 italic">&ldquo;{pr.statement}&rdquo;</div>}
                  </div>

                  {pr.status === 'Pending' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Approve promotion to ${pr.requested_role.replace('_', ' ')}? Existing account & earnings will be preserved.`)) {
                            callAdminAction(
                              { action: 'growth_network_promotion_review', requestId: pr.id, decision: 'Approved' },
                              pr.id
                            );
                          }
                        }}
                        disabled={busyId === pr.id}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Approve Promotion
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const note = window.prompt('Optional feedback for applicant:', '');
                          if (note !== null) {
                            callAdminAction(
                              { action: 'growth_network_promotion_review', requestId: pr.id, decision: 'Rejected', adminNote: note },
                              pr.id
                            );
                          }
                        }}
                        disabled={busyId === pr.id}
                        className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-bold cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: REFERRALS & COMMISSIONS */}
      {subTab === 'referrals' && (
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-slate-600">
              All attributed direct (₹100) and team (₹70 + ₹30) referrals. Commissions credit automatically when paid ₹399 registrations are approved.
            </p>
            <button
              type="button"
              onClick={handleExportReferralsCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-purple-800 text-white text-xs font-bold shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>

          {overview.attributions.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">No tracked referrals yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-bold">
                    <th className="py-2.5 pr-4">Student</th>
                    <th className="py-2.5 pr-4">Code / Type</th>
                    <th className="py-2.5 pr-4">Fee</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.attributions.map((a) => (
                    <tr key={a.id}>
                      <td className="py-3 pr-4">
                        <div className="font-bold text-slate-900">{a.registrations?.full_name || 'Student'}</div>
                        <div className="text-slate-500">{a.registrations?.email || ''}</div>
                      </td>
                      <td className="py-3 pr-4">
                        <span className="font-mono font-bold text-slate-800">{a.referral_code}</span>
                        <span className="ml-2 capitalize text-slate-500">({a.referral_type})</span>
                      </td>
                      <td className="py-3 pr-4 font-semibold text-slate-800">
                        {a.registrations?.plan_price || formatINR(a.program_fee)}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`px-2 py-0.5 rounded-full font-bold ${
                            a.status === 'Credited'
                              ? 'bg-emerald-100 text-emerald-800'
                              : a.status === 'Pending'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {a.status}
                        </span>
                      </td>
                      <td className="py-3 text-right space-x-2">
                        {a.status === 'Pending' && (
                          <button
                            type="button"
                            onClick={() => callAdminAction({ action: 'growth_hub_verify_commission', registrationId: a.registration_id }, a.id)}
                            disabled={busyId === a.id}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                          >
                            Verify &amp; Credit
                          </button>
                        )}
                        {a.status === 'Credited' && (
                          <button
                            type="button"
                            onClick={() => {
                              const reason = window.prompt('Reason for commission reversal (e.g. Refunded / Cancelled):', 'Registration refunded');
                              if (reason !== null) {
                                callAdminAction({ action: 'growth_hub_commission_reverse', registrationId: a.registration_id, reason }, a.id);
                              }
                            }}
                            disabled={busyId === a.id}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 font-bold cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Reverse
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: WITHDRAWALS */}
      {subTab === 'withdrawals' && (
        <div className="p-6 space-y-3">
          {overview.withdrawals.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">No withdrawal requests yet.</p>
          ) : (
            overview.withdrawals.map((w) => (
              <div
                key={w.id}
                className="p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-extrabold text-slate-900 text-base">{formatINR(w.amount)}</span>
                    <span className="text-xs font-bold text-slate-700">
                      {w.growth_partners?.full_name || 'Partner'} ({w.growth_partners?.partner_code || ''})
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        w.status === 'Paid'
                          ? 'bg-emerald-100 text-emerald-800'
                          : w.status === 'Pending'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {w.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 mt-1">
                    UPI: <strong className="font-mono">{w.upi_id}</strong>
                    {w.upi_reference ? ` • Paid Ref: ${w.upi_reference}` : ''}
                  </div>
                </div>

                {w.status === 'Pending' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const upiRef = window.prompt(`Enter UPI Transaction Reference for ${formatINR(w.amount)} paid to ${w.upi_id}:`);
                        if (upiRef && upiRef.trim()) {
                          callAdminAction(
                            { action: 'growth_hub_withdrawal_process', withdrawalId: w.id, decision: 'Paid', upiReference: upiRef.trim() },
                            w.id
                          );
                        }
                      }}
                      disabled={busyId === w.id}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Mark Paid
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const note = window.prompt('Rejection reason (reserved funds will return to wallet):', 'Invalid UPI details');
                        if (note !== null) {
                          callAdminAction(
                            { action: 'growth_hub_withdrawal_process', withdrawalId: w.id, decision: 'Rejected', adminNote: note },
                            w.id
                          );
                        }
                      }}
                      disabled={busyId === w.id}
                      className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-bold cursor-pointer"
                    >
                      Reject &amp; Refund
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 4: MISSING REFERRAL CLAIMS */}
      {subTab === 'claims' && (
        <div className="p-6 space-y-3">
          {overview.claims.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">No missing referral claims submitted.</p>
          ) : (
            overview.claims.map((c) => (
              <div
                key={c.id}
                className="p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900 text-sm">Student: {c.student_email}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        c.status === 'Approved'
                          ? 'bg-emerald-100 text-emerald-800'
                          : c.status === 'Pending'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {c.status}
                    </span>
                  </div>
                  <div className="text-slate-600">
                    Claimed by: <strong>{c.growth_partners?.full_name || 'Partner'}</strong> ({c.growth_partners?.partner_code || ''})
                  </div>
                  {c.proof_note && <div className="text-slate-500">Note: {c.proof_note}</div>}
                </div>

                {c.status === 'Pending' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => callAdminAction({ action: 'growth_hub_claim_review', claimId: c.id, decision: 'Approved' }, c.id)}
                      disabled={busyId === c.id}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Approve &amp; Attribute
                    </button>
                    <button
                      type="button"
                      onClick={() => callAdminAction({ action: 'growth_hub_claim_review', claimId: c.id, decision: 'Rejected' }, c.id)}
                      disabled={busyId === c.id}
                      className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-bold cursor-pointer"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 5: CAMPAIGNS */}
      {subTab === 'campaigns' && (
        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleCampaignSubmit} className="lg:col-span-5 p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">
              {campaignForm.id ? 'Edit Campaign' : 'Create Referral Campaign'}
            </h3>
            <p className="text-[11px] text-slate-500">
              Total commission is strictly capped at ₹100 (Direct ≤ ₹100; Associate + Team ≤ ₹100). Changing rates never affects past earned commissions.
            </p>
            <input
              type="text"
              required
              value={campaignForm.name}
              onChange={(e) => setCampaignForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Campaign Name"
              className="w-full px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm"
            />
            <textarea
              rows={2}
              value={campaignForm.description}
              onChange={(e) => setCampaignForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Short description"
              className="w-full px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Program Fee (₹)</label>
                <input
                  type="number"
                  value={campaignForm.programFee}
                  onChange={(e) => setCampaignForm((f) => ({ ...f, programFee: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Direct (₹)</label>
                <input
                  type="number"
                  max={100}
                  value={campaignForm.directCommission}
                  onChange={(e) => setCampaignForm((f) => ({ ...f, directCommission: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Associate (₹)</label>
                <input
                  type="number"
                  max={100}
                  value={campaignForm.associateCommission}
                  onChange={(e) => setCampaignForm((f) => ({ ...f, associateCommission: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Team Bonus (₹)</label>
                <input
                  type="number"
                  max={100}
                  value={campaignForm.teamCommission}
                  onChange={(e) => setCampaignForm((f) => ({ ...f, teamCommission: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
                />
              </div>
            </div>
            <select
              value={campaignForm.status}
              onChange={(e) => setCampaignForm((f) => ({ ...f, status: e.target.value }))}
              className="w-full px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold"
            >
              <option value="Active">Active</option>
              <option value="Paused">Paused</option>
              <option value="Archived">Archived</option>
            </select>
            <button
              type="submit"
              disabled={busyId === 'campaign-save'}
              className="w-full py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold cursor-pointer"
            >
              {busyId === 'campaign-save' ? 'Saving...' : campaignForm.id ? 'Update Campaign' : 'Save Campaign'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {overview.campaigns.map((c) => (
              <div key={c.id} className="p-4 rounded-2xl border border-slate-200 flex items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-slate-900 text-sm">{c.name}</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold">
                      {c.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 mt-1">
                    Fee: {formatINR(c.program_fee)} • Direct: {formatINR(c.direct_commission)} • Associate: {formatINR(c.associate_commission)} • Team: {formatINR(c.team_commission)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setCampaignForm({
                      id: c.id,
                      name: c.name,
                      description: c.description || '',
                      programFee: c.program_fee,
                      directCommission: c.direct_commission,
                      associateCommission: c.associate_commission,
                      teamCommission: c.team_commission,
                      status: c.status
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer shrink-0"
                >
                  Edit
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      {/* TAB 6: AUDIT HISTORY */}
      {subTab === 'audit' && (
        <div className="p-6">
          {(overview.auditLogs || []).length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">No audit logs recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
              {overview.auditLogs.map((log) => (
                <div key={log.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-mono font-bold text-purple-800 bg-purple-50 px-2 py-0.5 rounded">
                      {log.action}
                    </span>
                    <span className="ml-2 text-slate-700 font-semibold">{log.actor_email}</span>
                    <span className="ml-2 text-slate-500">
                      ({log.target_type}{log.target_id ? ` #${String(log.target_id).slice(0, 8)}` : ''})
                    </span>
                  </div>
                  <span className="text-slate-400">
                    {new Date(log.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default AdminGrowthPartners;
