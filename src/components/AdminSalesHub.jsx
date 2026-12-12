import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  PhoneCall,
  Upload,
  Users,
  BarChart3,
  Clock,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FileSpreadsheet,
  UserCheck,
  Sparkles,
  Eye,
  ShieldCheck,
  X
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  adminListAllLeads,
  adminImportLeads,
  adminAssignLeads,
  adminVerifyLeadPermission,
  adminGetAutoAssignSettings,
  adminSaveAutoAssignSettings,
  adminPreviewAutoAssign,
  adminRunAutoAssign,
  adminGetSalesReports
} from '../utils/salesHubClient';
import { parseLeadUploadFile } from '../utils/leadFileParser';

const AdminSalesHub = () => {
  const [subTab, setSubTab] = useState('leads'); // 'leads' | 'upload' | 'reports' | 'followups'
  const [leads, setLeads] = useState([]);
  const [reports, setReports] = useState(null);
  const [approvedCallers, setApprovedCallers] = useState([]);
  const [autoSettings, setAutoSettings] = useState({
    autoAssignEnabled: false,
    dailyAssignmentLimit: null,
    requireVerifiedPermission: true
  });
  const [callerPreferences, setCallerPreferences] = useState([]);
  const [callerWorkloads, setCallerWorkloads] = useState([]);
  const [dailyLimitInput, setDailyLimitInput] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  // Selection & manual assignment / verification
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [assigneeId, setAssigneeId] = useState('');
  const [assigning, setAssigning] = useState(false);

  // Auto-assign actions & preview modal
  const [savingAutoCfg, setSavingAutoCfg] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [runningAutoAssign, setRunningAutoAssign] = useState(false);
  const [previewModal, setPreviewModal] = useState(null);

  // Excel / CSV preview state
  const [uploadPreview, setUploadPreview] = useState(null);
  const [markPermissionVerified, setMarkPermissionVerified] = useState(false);
  const [importing, setImporting] = useState(false);

  const applyFetchedPayload = useCallback((leadsRes, reportsRes, partnersRes, autoRes) => {
    setLeads(leadsRes.leads || []);
    setReports(reportsRes);
    const activeApproved = (partnersRes.partners || []).filter((p) => p.status === 'Approved');
    setApprovedCallers(activeApproved);
    if (autoRes?.settings) {
      setAutoSettings(autoRes.settings);
      setDailyLimitInput(
        autoRes.settings.dailyAssignmentLimit ? String(autoRes.settings.dailyAssignmentLimit) : ''
      );
    }
    setCallerPreferences(autoRes?.callerPreferences || []);
    setCallerWorkloads(autoRes?.workloads || []);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const [leadsRes, reportsRes, partnersRes, autoRes] = await Promise.all([
        adminListAllLeads(),
        adminGetSalesReports(),
        fetch('/api/issue-certificate?mode=growth_partners_list', {
          headers: { Authorization: `Bearer ${session?.access_token || ''}` }
        }).then((r) => r.json().catch(() => ({ partners: [] }))),
        adminGetAutoAssignSettings().catch(() => null)
      ]);
      applyFetchedPayload(leadsRes, reportsRes, partnersRes, autoRes);
    } catch (err) {
      setError(err.message || 'Could not connect to Cloudflare Sales Hub Worker.');
    } finally {
      setLoading(false);
    }
  }, [applyFetchedPayload]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const [leadsRes, reportsRes, partnersRes, autoRes] = await Promise.all([
          adminListAllLeads(),
          adminGetSalesReports(),
          fetch('/api/issue-certificate?mode=growth_partners_list', {
            headers: { Authorization: `Bearer ${session?.access_token || ''}` }
          }).then((r) => r.json().catch(() => ({ partners: [] }))),
          adminGetAutoAssignSettings().catch(() => null)
        ]);
        if (!cancelled) {
          applyFetchedPayload(leadsRes, reportsRes, partnersRes, autoRes);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Could not load Sales Hub data.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyFetchedPayload]);

  // Combine approved Supabase callers with D1 sales_callers preferences & live workloads
  const mergedCallers = useMemo(() => {
    const prefByAuth = new Map();
    const prefByEmail = new Map();
    for (const p of callerPreferences) {
      if (p.auth_id) prefByAuth.set(String(p.auth_id), p);
      if (p.email) prefByEmail.set(String(p.email).toLowerCase(), p);
    }
    const workloadByAuth = new Map();
    const workloadByEmail = new Map();
    for (const w of callerWorkloads) {
      if (w.authId) workloadByAuth.set(String(w.authId), w);
      if (w.email) workloadByEmail.set(String(w.email).toLowerCase(), w);
    }

    return approvedCallers.map((c) => {
      const emailLower = String(c.email || '').toLowerCase();
      const pref = prefByAuth.get(String(c.id)) || prefByEmail.get(emailLower);
      const wl = workloadByAuth.get(String(c.id)) || workloadByEmail.get(emailLower);
      return {
        authId: c.id,
        id: c.id,
        email: c.email,
        fullName: c.fullName,
        role: c.role || 'growth_partner',
        status: c.status,
        salesEnabled: pref ? Number(pref.sales_enabled) === 1 : true,
        pendingWorkload: wl?.pendingWorkload ?? 0,
        assignedToday: wl?.assignedToday ?? 0,
        totalAssigned: wl?.totalAssigned ?? 0
      };
    });
  }, [approvedCallers, callerPreferences, callerWorkloads]);

  const callersPayload = useMemo(
    () =>
      mergedCallers.map((c) => ({
        authId: c.authId,
        email: c.email,
        fullName: c.fullName,
        role: c.role,
        status: c.status,
        salesEnabled: c.salesEnabled
      })),
    [mergedCallers]
  );

  const handleToggleAutoAssign = async () => {
    setSavingAutoCfg(true);
    setError(null);
    setNotice(null);
    try {
      const nextVal = !autoSettings.autoAssignEnabled;
      const res = await adminSaveAutoAssignSettings({ autoAssignEnabled: nextVal });
      if (res.settings) setAutoSettings(res.settings);
      setNotice(
        nextVal
          ? 'Auto Assignment turned ON. New eligible CSV/Excel leads will be distributed by lowest pending workload.'
          : 'Auto Assignment turned OFF. Imported leads will remain unassigned until assigned manually or via Auto Assign Leads.'
      );
    } catch (err) {
      setError(err.message || 'Could not update Auto Assignment toggle.');
    } finally {
      setSavingAutoCfg(false);
    }
  };

  const handleSaveDailyLimit = async () => {
    setSavingAutoCfg(true);
    setError(null);
    setNotice(null);
    try {
      const parsed = dailyLimitInput.trim() === '' ? null : Number(dailyLimitInput);
      const res = await adminSaveAutoAssignSettings({
        dailyAssignmentLimit: parsed && parsed > 0 ? Math.floor(parsed) : null
      });
      if (res.settings) {
        setAutoSettings(res.settings);
        setDailyLimitInput(res.settings.dailyAssignmentLimit ? String(res.settings.dailyAssignmentLimit) : '');
      }
      setNotice(
        res.settings?.dailyAssignmentLimit
          ? `Daily assignment limit saved: ${res.settings.dailyAssignmentLimit} lead(s) per caller.`
          : 'Daily assignment limit cleared (Unlimited).'
      );
    } catch (err) {
      setError(err.message || 'Failed to update daily assignment limit.');
    } finally {
      setSavingAutoCfg(false);
    }
  };

  const handleToggleCallerSales = async (caller) => {
    setSavingAutoCfg(true);
    setError(null);
    setNotice(null);
    try {
      await adminSaveAutoAssignSettings({
        callerToggle: {
          authId: caller.authId,
          email: caller.email,
          fullName: caller.fullName,
          role: caller.role,
          salesEnabled: !caller.salesEnabled
        }
      });
      setNotice(
        `${caller.fullName} is now ${!caller.salesEnabled ? 'Sales Enabled' : 'Paused from Auto Assignment'}.`
      );
      await loadAll();
    } catch (err) {
      setError(err.message || 'Could not update caller sales status.');
    } finally {
      setSavingAutoCfg(false);
    }
  };

  const handleOpenPreview = async () => {
    if (callersPayload.length === 0) {
      setError('No approved active callers available for assignment.');
      return;
    }
    setPreviewLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminPreviewAutoAssign({ callers: callersPayload });
      setPreviewModal(res.preview);
    } catch (err) {
      setError(err.message || 'Failed to compute assignment preview.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConfirmAutoAssign = async () => {
    if (callersPayload.length === 0) {
      setError('No approved active callers available.');
      return;
    }
    setRunningAutoAssign(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminRunAutoAssign({ callers: callersPayload });
      setPreviewModal(null);
      setNotice(
        `Auto-assigned ${res.assignedCount || 0} eligible lead(s) using workload balance.` +
          (res.skippedOptedOut ? ` ${res.skippedOptedOut} opted-out excluded.` : '') +
          (res.skippedDueToLimit ? ` ${res.skippedDueToLimit} held by daily limit.` : '') +
          (res.skippedConflicts ? ` ${res.skippedConflicts} skipped due to concurrent update.` : '')
      );
      await loadAll();
    } catch (err) {
      setError(err.message || 'Auto assignment failed.');
    } finally {
      setRunningAutoAssign(false);
    }
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const existingPhones = new Set(leads.map((l) => l.phone_normalized).filter(Boolean));
      const parsed = await parseLeadUploadFile(file, existingPhones);
      setUploadPreview(parsed);
    } catch (err) {
      setError(err.message || 'Failed to parse file.');
    }
    e.target.value = '';
  };

  const handleConfirmImport = async () => {
    if (!uploadPreview) return;
    const validLeads = uploadPreview.rows.filter((r) => r.isValid);
    if (validLeads.length === 0) {
      setError('No valid non-duplicate rows to import.');
      return;
    }

    setImporting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminImportLeads(validLeads, uploadPreview.fileName, {
        callers: autoSettings.autoAssignEnabled ? callersPayload : undefined,
        markPermissionVerified
      });
      let msg = `Imported ${res.importedCount} leads (${res.duplicateCount || 0} duplicates skipped, ${res.suppressedCount || 0} opted-out suppressed).`;
      if (res.autoAssignResult) {
        if (res.autoAssignResult.ok) {
          msg += ` Auto-assigned ${res.autoAssignResult.assignedCount} lead(s) across active callers.`;
        } else {
          msg += ` Auto-assignment skipped: ${res.autoAssignResult.error || 'lock active'}.`;
        }
      }
      setNotice(msg);
      setUploadPreview(null);
      setSubTab('leads');
      await loadAll();
    } catch (err) {
      setError(err.message || 'Lead import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleAssignSelected = async () => {
    if (selectedIds.size === 0 || !assigneeId) return;
    const target = approvedCallers.find((c) => c.id === assigneeId);
    if (!target) return;

    setAssigning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminAssignLeads({
        leadIds: Array.from(selectedIds),
        assigneeAuthId: target.id,
        assigneeEmail: target.email,
        assigneeName: target.fullName
      });
      setNotice(
        `Assigned ${res.assignedCount} lead(s) to ${target.fullName}` +
          (res.reassignedCount ? ` (${res.reassignedCount} reassigned cleanly)` : '') +
          (res.skippedOptedOut ? ` • ${res.skippedOptedOut} opted-out skipped` : '') +
          '.'
      );
      setSelectedIds(new Set());
      await loadAll();
    } catch (err) {
      setError(err.message || 'Assignment failed.');
    } finally {
      setAssigning(false);
    }
  };

  const handleVerifySelectedPermission = async () => {
    if (selectedIds.size === 0) return;
    setAssigning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminVerifyLeadPermission(Array.from(selectedIds), 'verified');
      setNotice(
        `Verified contact permission for ${res.updatedCount} lead(s)` +
          (res.skippedOptedOut ? ` (${res.skippedOptedOut} opted-out unchanged)` : '') +
          '.'
      );
      setSelectedIds(new Set());
      await loadAll();
    } catch (err) {
      setError(err.message || 'Failed to verify contact permission.');
    } finally {
      setAssigning(false);
    }
  };

  const toggleLead = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const summary = reports?.summary || {
    totalLeads: leads.length,
    unassignedLeads: 0,
    interestedLeads: 0,
    convertedLeads: 0,
    totalCallsLogged: 0,
    pendingFollowUpsCount: 0
  };

  const activeSalesCallersCount = mergedCallers.filter((c) => c.salesEnabled).length;

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
            <PhoneCall className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-black text-slate-900 tracking-tight">DAKH Sales Hub (Cloudflare D1)</h2>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Upload Excel/CSV business leads, balance workloads automatically across approved callers, verify contact permissions, and monitor reports.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadAll}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Sub-Tabs */}
      <div className="px-6 pt-3 bg-slate-50/70 border-b border-slate-200 flex items-center gap-2 overflow-x-auto">
        {[
          { id: 'leads', label: `Business Leads (${summary.totalLeads})`, icon: Users },
          { id: 'upload', label: 'Excel / CSV Upload', icon: Upload },
          { id: 'reports', label: `Call & Performance Reports (${summary.totalCallsLogged})`, icon: BarChart3 },
          { id: 'followups', label: `Follow-Ups (${summary.pendingFollowUpsCount})`, icon: Clock }
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold border-b-2 whitespace-nowrap cursor-pointer transition-colors ${
                active ? 'border-purple-600 text-purple-800 bg-white rounded-t-xl' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Alerts */}
      {(error || notice) && (
        <div className="px-6 pt-4 space-y-2">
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

      {/* TAB 1: BUSINESS LEADS, AUTO-ASSIGNMENT & WORKLOADS */}
      {subTab === 'leads' && (
        <div className="p-6 space-y-5">
          {/* Auto Assignment Controls Bar */}
          <div className="p-4 rounded-2xl bg-purple-50/60 border border-purple-200/80 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Sparkles className="w-4 h-4 text-purple-700" />
                  <h3 className="text-sm font-extrabold text-slate-950">Workload-Balanced Auto Assignment</h3>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      autoSettings.autoAssignEnabled
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {autoSettings.autoAssignEnabled ? 'ON (Auto after import)' : 'OFF (Manual)'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  Prioritizes sales-enabled callers with the lowest pending workload. Active callers:{' '}
                  <strong>{activeSalesCallersCount}</strong> / {mergedCallers.length}. Opted-out leads are automatically excluded.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleAutoAssign}
                  disabled={savingAutoCfg}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer border transition-colors ${
                    autoSettings.autoAssignEnabled
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                      : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                  }`}
                >
                  Auto Assignment: {autoSettings.autoAssignEnabled ? 'ON' : 'OFF'}
                </button>

                <button
                  type="button"
                  onClick={handleOpenPreview}
                  disabled={previewLoading || summary.unassignedLeads === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-800 border border-slate-200 text-xs font-bold cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-purple-700" />
                  {previewLoading ? 'Calculating...' : 'Assignment Preview'}
                </button>

                <button
                  type="button"
                  onClick={handleConfirmAutoAssign}
                  disabled={runningAutoAssign || summary.unassignedLeads === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {runningAutoAssign ? 'Assigning...' : `Auto Assign Leads (${summary.unassignedLeads})`}
                </button>
              </div>
            </div>

            {/* Optional Daily Limit + Caller Workload Strip */}
            <div className="pt-3 border-t border-purple-200/60 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="font-bold text-slate-700">Daily Limit / Caller (Optional):</label>
                <input
                  type="number"
                  min="1"
                  value={dailyLimitInput}
                  onChange={(e) => setDailyLimitInput(e.target.value)}
                  placeholder="Unlimited"
                  className="w-28 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-bold"
                />
                <button
                  type="button"
                  onClick={handleSaveDailyLimit}
                  disabled={savingAutoCfg}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-purple-800 text-white text-xs font-bold cursor-pointer"
                >
                  Save Limit
                </button>
              </div>
            </div>

            {mergedCallers.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {mergedCallers.map((c) => (
                  <div
                    key={c.authId}
                    className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                      c.salesEnabled ? 'bg-white border-slate-200' : 'bg-slate-100/80 border-slate-200 opacity-75'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{c.fullName}</div>
                      <div className="text-[11px] text-slate-500">
                        Pending: <strong className="text-purple-800">{c.pendingWorkload}</strong> • Today:{' '}
                        <strong>
                          {c.assignedToday}
                          {autoSettings.dailyAssignmentLimit ? `/${autoSettings.dailyAssignmentLimit}` : ''}
                        </strong>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleCallerSales(c)}
                      disabled={savingAutoCfg}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer border ${
                        c.salesEnabled
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                          : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {c.salesEnabled ? 'Sales ON' : 'Paused'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Manual Assignment / Reassignment & Permission Bar */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="text-xs font-semibold text-slate-600">
              Selected: <strong className="text-slate-900">{selectedIds.size}</strong> lead(s) • Unassigned:{' '}
              <strong className="text-slate-900">{summary.unassignedLeads}</strong>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleVerifySelectedPermission}
                disabled={assigning || selectedIds.size === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Verify Permission
              </button>
              <select
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700"
              >
                <option value="">Select Approved Caller...</option>
                {approvedCallers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} ({c.role.replace('_', ' ')})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleAssignSelected}
                disabled={assigning || selectedIds.size === 0 || !assigneeId}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                {assigning ? 'Saving...' : 'Assign / Reassign Selected'}
              </button>
            </div>
          </div>

          {loading ? (
            <div className="py-10 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-purple-700" />
            </div>
          ) : leads.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">
              No business leads imported yet. Use the Excel / CSV Upload tab to import leads.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-bold">
                    <th className="py-2 pr-3 w-8" />
                    <th className="py-2 pr-4">Business</th>
                    <th className="py-2 pr-4">Location</th>
                    <th className="py-2 pr-4">Phone</th>
                    <th className="py-2 pr-4">Assigned To</th>
                    <th className="py-2 pr-4">Permission</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leads.map((lead) => {
                    const isOptedOut = Number(lead.do_not_call) === 1 || lead.status === 'Opted Out';
                    const isVerified = lead.permission_verified === true;
                    return (
                      <tr key={lead.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(lead.id)}
                            onChange={() => toggleLead(lead.id)}
                            className="rounded border-slate-300 text-purple-600"
                          />
                        </td>
                        <td className="py-2.5 pr-4">
                          <div className="font-bold text-slate-900">{lead.business_name}</div>
                          <div className="text-[11px] text-slate-500">{lead.business_type || '—'}</div>
                        </td>
                        <td className="py-2.5 pr-4 text-slate-600">{lead.location || lead.address || '—'}</td>
                        <td className="py-2.5 pr-4 font-mono text-slate-800">{lead.phone || '—'}</td>
                        <td className="py-2.5 pr-4 text-slate-700 font-semibold">
                          {lead.assigned_to_name || lead.assigned_to_email || <span className="text-slate-400">Unassigned</span>}
                        </td>
                        <td className="py-2.5 pr-4">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                              isOptedOut
                                ? 'bg-rose-100 text-rose-800'
                                : isVerified
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {isOptedOut ? 'Opted Out' : isVerified ? 'Verified' : 'Unverified'}
                          </span>
                        </td>
                        <td className="py-2.5">
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold">
                            {lead.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: EXCEL (.xlsx) & CSV UPLOAD WITH PREVIEW & DUPLICATE VALIDATION */}
      {subTab === 'upload' && (
        <div className="p-6 space-y-5">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              Auto Assignment after CSV import is currently{' '}
              <strong className={autoSettings.autoAssignEnabled ? 'text-emerald-700' : 'text-slate-700'}>
                {autoSettings.autoAssignEnabled ? 'ON' : 'OFF'}
              </strong>
              {autoSettings.autoAssignEnabled
                ? ` — Eligible leads will be auto-distributed across ${activeSalesCallersCount} active caller(s).`
                : ' — Imported leads will stay unassigned until you assign them.'}
            </div>
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={markPermissionVerified}
                onChange={(e) => setMarkPermissionVerified(e.target.checked)}
                className="rounded border-slate-300 text-purple-600"
              />
              Mark contact permission verified
            </label>
          </div>

          <label className="block p-8 rounded-2xl border-2 border-dashed border-slate-300 hover:border-purple-500 bg-slate-50/70 text-center cursor-pointer transition-colors">
            <FileSpreadsheet className="w-8 h-8 text-purple-700 mx-auto mb-2" />
            <div className="text-sm font-extrabold text-slate-900">Upload Excel (.xlsx) or CSV Lead File</div>
            <p className="text-xs text-slate-500 mt-1">
              Supported columns: Business Name, Business Type, Address, Location, Phone, Email, Website, Suggested Approach.
            </p>
            <input type="file" accept=".csv,.xlsx" onChange={handleFileChange} className="hidden" />
          </label>

          {uploadPreview && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-purple-50 border border-purple-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-purple-950">
                  <strong>{uploadPreview.fileName}</strong> — Total: {uploadPreview.totalRows} • Valid:{' '}
                  <strong className="text-emerald-700">{uploadPreview.validCount}</strong> • Duplicates:{' '}
                  <strong className="text-amber-700">{uploadPreview.duplicateCount}</strong> • Invalid:{' '}
                  <strong className="text-rose-700">{uploadPreview.invalidCount}</strong>
                </div>
                <button
                  type="button"
                  onClick={handleConfirmImport}
                  disabled={importing || uploadPreview.validCount === 0}
                  className="px-4 py-2 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  {importing ? 'Importing...' : `Import ${uploadPreview.validCount} Valid Leads`}
                </button>
              </div>

              <div className="overflow-x-auto max-h-80 border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 sticky top-0">
                    <tr className="border-b border-slate-200 text-slate-500 font-bold">
                      <th className="p-2.5">Row</th>
                      <th className="p-2.5">Business Name</th>
                      <th className="p-2.5">Type</th>
                      <th className="p-2.5">Location</th>
                      <th className="p-2.5">Phone</th>
                      <th className="p-2.5">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {uploadPreview.rows.slice(0, 100).map((r) => (
                      <tr key={r.rowNumber} className={r.isValid ? '' : 'bg-rose-50/40'}>
                        <td className="p-2.5 text-slate-400">#{r.rowNumber}</td>
                        <td className="p-2.5 font-bold text-slate-900">{r.businessName || '—'}</td>
                        <td className="p-2.5 text-slate-600">{r.businessType || '—'}</td>
                        <td className="p-2.5 text-slate-600">{r.location || '—'}</td>
                        <td className="p-2.5 font-mono text-slate-800">{r.phone || '—'}</td>
                        <td className="p-2.5">
                          {r.isValid ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">Ready</span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold">{r.issue}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CALL & CALLER PERFORMANCE REPORTS */}
      {subTab === 'reports' && (
        <div className="p-6 space-y-6">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 mb-3">Caller Performance Summary</h3>
            {(reports?.callerPerformance || []).length === 0 ? (
              <p className="text-xs text-slate-500">No caller activity recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-bold">
                      <th className="py-2 pr-4">Caller</th>
                      <th className="py-2 pr-4 text-right">Assigned</th>
                      <th className="py-2 pr-4 text-right">Calls Logged</th>
                      <th className="py-2 pr-4 text-right">Interested</th>
                      <th className="py-2 pr-4 text-right">Converted</th>
                      <th className="py-2 text-right">Pending Follow-Ups</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reports.callerPerformance.map((p) => (
                      <tr key={p.callerEmail}>
                        <td className="py-2.5 pr-4 font-bold text-slate-900">{p.callerName}</td>
                        <td className="py-2.5 pr-4 text-right text-slate-700">{p.assignedLeads}</td>
                        <td className="py-2.5 pr-4 text-right text-slate-700">{p.callsLogged}</td>
                        <td className="py-2.5 pr-4 text-right text-purple-800 font-bold">{p.interested}</td>
                        <td className="py-2.5 pr-4 text-right text-emerald-700 font-extrabold">{p.converted}</td>
                        <td className="py-2.5 text-right text-amber-700 font-bold">{p.followUpsPending}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <h3 className="text-sm font-extrabold text-slate-900 mb-3">Recent Call Logs</h3>
            {(reports?.recentCalls || []).length === 0 ? (
              <p className="text-xs text-slate-500">No calls logged yet.</p>
            ) : (
              <div className="space-y-2">
                {reports.recentCalls.slice(0, 20).map((c) => (
                  <div key={c.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-slate-900">{c.caller_name || c.caller_email}</span>
                      <span className="ml-2 px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 font-bold">{c.call_status}</span>
                      {c.notes && <p className="text-slate-600 mt-1">{c.notes}</p>}
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0">
                      {new Date(c.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: FOLLOW-UP TRACKING */}
      {subTab === 'followups' && (
        <div className="p-6">
          {(reports?.pendingFollowUps || []).length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">No pending follow-ups scheduled.</p>
          ) : (
            <div className="space-y-2.5">
              {reports.pendingFollowUps.map((f) => (
                <div key={f.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900">Caller: {f.caller_email}</div>
                    {f.note && <p className="text-slate-600 mt-0.5">{f.note}</p>}
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 font-bold shrink-0">
                    Due: {new Date(f.scheduled_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ASSIGNMENT PREVIEW MODAL */}
      {previewModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-slate-950">Auto Assignment Preview</h3>
                <p className="text-xs text-slate-500">
                  Eligible unassigned: <strong>{previewModal.totalEligible}</strong> • Will assign:{' '}
                  <strong className="text-purple-700">{previewModal.totalPlanned}</strong>
                  {previewModal.skippedDueToLimit > 0 ? ` • Held by daily limit: ${previewModal.skippedDueToLimit}` : ''}
                  {previewModal.skippedOptedOut > 0 ? ` • Excluded opted-out: ${previewModal.skippedOptedOut}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewModal(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              {(previewModal.perCallerSummary || []).length === 0 ? (
                <p className="text-xs text-slate-600">
                  No sales-enabled callers found. Enable at least one caller in the workload bar to distribute leads.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 font-bold">
                        <th className="py-2 pr-4">Caller</th>
                        <th className="py-2 pr-4 text-right">Current Pending</th>
                        <th className="py-2 pr-4 text-right">New Leads</th>
                        <th className="py-2 pr-4 text-right">Projected Pending</th>
                        <th className="py-2 text-right">Today&apos;s Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewModal.perCallerSummary.map((row) => (
                        <tr key={row.email}>
                          <td className="py-2.5 pr-4 font-bold text-slate-900">{row.fullName}</td>
                          <td className="py-2.5 pr-4 text-right text-slate-600">{row.initialPendingWorkload}</td>
                          <td className="py-2.5 pr-4 text-right font-extrabold text-purple-700">+{row.newlyAssigned}</td>
                          <td className="py-2.5 pr-4 text-right font-bold text-slate-900">{row.projectedPendingWorkload}</td>
                          <td className="py-2.5 text-right text-slate-600">
                            {row.initialAssignedToday} → <strong>{row.projectedAssignedToday}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreviewModal(null)}
                className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmAutoAssign}
                disabled={runningAutoAssign || previewModal.totalPlanned === 0}
                className="px-5 py-2 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {runningAutoAssign ? 'Assigning...' : `Confirm & Auto Assign (${previewModal.totalPlanned})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminSalesHub;
