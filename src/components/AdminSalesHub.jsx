import { useState, useEffect, useCallback } from 'react';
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
  UserCheck
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  adminListAllLeads,
  adminImportLeads,
  adminAssignLeads,
  adminGetSalesReports
} from '../utils/salesHubClient';
import { parseLeadUploadFile } from '../utils/leadFileParser';

const AdminSalesHub = () => {
  const [subTab, setSubTab] = useState('leads'); // 'leads' | 'upload' | 'reports' | 'followups'
  const [leads, setLeads] = useState([]);
  const [reports, setReports] = useState(null);
  const [approvedCallers, setApprovedCallers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  // Selection & assignment
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [assigneeId, setAssigneeId] = useState('');
  const [assigning, setAssigning] = useState(false);

  // Excel / CSV preview state
  const [uploadPreview, setUploadPreview] = useState(null);
  const [importing, setImporting] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const [leadsRes, reportsRes, partnersRes] = await Promise.all([
        adminListAllLeads(),
        adminGetSalesReports(),
        fetch('/api/issue-certificate?mode=growth_partners_list', {
          headers: { Authorization: `Bearer ${session?.access_token || ''}` }
        }).then((r) => r.json().catch(() => ({ partners: [] })))
      ]);

      setLeads(leadsRes.leads || []);
      setReports(reportsRes);
      setApprovedCallers(
        (partnersRes.partners || []).filter((p) => p.status === 'Approved')
      );
    } catch (err) {
      setError(err.message || 'Could not connect to Cloudflare Sales Hub Worker.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const [leadsRes, reportsRes, partnersRes] = await Promise.all([
          adminListAllLeads(),
          adminGetSalesReports(),
          fetch('/api/issue-certificate?mode=growth_partners_list', {
            headers: { Authorization: `Bearer ${session?.access_token || ''}` }
          }).then((r) => r.json().catch(() => ({ partners: [] })))
        ]);
        if (!cancelled) {
          setLeads(leadsRes.leads || []);
          setReports(reportsRes);
          setApprovedCallers((partnersRes.partners || []).filter((p) => p.status === 'Approved'));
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
  }, []);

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
      const res = await adminImportLeads(validLeads, uploadPreview.fileName);
      setNotice(
        `Imported ${res.importedCount} leads (${res.duplicateCount || 0} duplicates skipped, ${res.suppressedCount || 0} opted-out suppressed).`
      );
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
      setNotice(`Assigned ${res.assignedCount} business lead(s) to ${target.fullName}.`);
      setSelectedIds(new Set());
      await loadAll();
    } catch (err) {
      setError(err.message || 'Assignment failed.');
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
              Upload Excel/CSV business leads, assign to approved callers, monitor call reports, and track follow-ups.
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

      {/* TAB 1: BUSINESS LEADS & ASSIGNMENT */}
      {subTab === 'leads' && (
        <div className="p-6 space-y-4">
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="text-xs font-semibold text-slate-600">
              Selected: <strong className="text-slate-900">{selectedIds.size}</strong> lead(s) • Unassigned:{' '}
              <strong className="text-slate-900">{summary.unassignedLeads}</strong>
            </div>
            <div className="flex flex-wrap items-center gap-2">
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
                {assigning ? 'Assigning...' : 'Assign Selected'}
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
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leads.map((lead) => (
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
                      <td className="py-2.5">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold">
                          {lead.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: EXCEL (.xlsx) & CSV UPLOAD WITH PREVIEW & DUPLICATE VALIDATION */}
      {subTab === 'upload' && (
        <div className="p-6 space-y-5">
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
    </div>
  );
};

export default AdminSalesHub;
