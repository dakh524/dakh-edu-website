import { useState, useEffect, useCallback } from 'react';
import {
  PhoneCall,
  MapPin,
  Building2,
  Lightbulb,
  Calendar,
  Clock,
  RefreshCw,
  Ban,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  MessageSquare,
  BarChart3,
  UserCheck,
  ClipboardList,
  ShieldCheck
} from 'lucide-react';
import {
  getAssignedLeads,
  getLeadDetail,
  logLeadCall,
  optOutLead
} from '../utils/salesHubClient';

const CALL_STATUSES = [
  'Called',
  'Interested',
  'Follow-Up',
  'Converted',
  'Not Interested',
  'No Answer'
];

const STATUS_BAR_STYLES = {
  New: 'bg-slate-400',
  Called: 'bg-indigo-500',
  Interested: 'bg-emerald-500',
  'Follow-Up': 'bg-amber-500',
  Converted: 'bg-purple-700',
  'Not Interested': 'bg-slate-300',
  'No Answer': 'bg-orange-400',
  'Opted Out': 'bg-rose-500'
};

const statusBadgeClass = (status, isBlocked = false) => {
  if (isBlocked || status === 'Opted Out') return 'bg-rose-100 text-rose-800';
  if (status === 'Converted') return 'bg-purple-100 text-purple-800';
  if (status === 'Interested') return 'bg-emerald-100 text-emerald-800';
  if (status === 'Follow-Up') return 'bg-amber-100 text-amber-800';
  if (status === 'Called') return 'bg-indigo-100 text-indigo-800';
  return 'bg-slate-100 text-slate-700';
};

const WorkspaceSalesHub = ({ profile }) => {
  const [leads, setLeads] = useState([]);
  const [followUps, setFollowUps] = useState([]);
  const [callLogs, setCallLogs] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [workerNotice, setWorkerNotice] = useState(null);

  // Active lead modal state
  const [activeLeadId, setActiveLeadId] = useState(null);
  const [leadDetail, setLeadDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Call log form
  const [callStatus, setCallStatus] = useState('Called');
  const [notes, setNotes] = useState('');
  const [customerRequirements, setCustomerRequirements] = useState('');
  const [nextFollowupAt, setNextFollowupAt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionMsg, setActionMsg] = useState(null);

  const applyPayload = useCallback((data) => {
    setLeads(data.leads || []);
    setFollowUps(data.followUps || []);
    setCallLogs(data.callLogs || []);
    setAnalytics(data.analytics || null);
  }, []);

  const loadLeads = useCallback(
    async (filterVal = '') => {
      setLoading(true);
      setWorkerNotice(null);
      try {
        const data = await getAssignedLeads(filterVal);
        applyPayload(data);
      } catch (err) {
        setWorkerNotice(err.message || 'Unable to connect to the Sales Hub Worker.');
      } finally {
        setLoading(false);
      }
    },
    [applyPayload]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await getAssignedLeads(statusFilter);
        if (!cancelled) {
          applyPayload(data);
          setWorkerNotice(null);
        }
      } catch (err) {
        if (!cancelled) {
          setWorkerNotice(err.message || 'Unable to connect to the Sales Hub Worker.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [statusFilter, applyPayload]);

  const openLeadModal = async (leadId) => {
    setActiveLeadId(leadId);
    setDetailLoading(true);
    setActionMsg(null);
    try {
      const data = await getLeadDetail(leadId);
      setLeadDetail(data);
      setCallStatus(
        data.lead?.status && CALL_STATUSES.includes(data.lead.status) ? data.lead.status : 'Called'
      );
      setCustomerRequirements(data.lead?.customer_requirements || '');
      setNotes('');
      setNextFollowupAt('');
    } catch (err) {
      setActionMsg({ isError: true, text: err.message });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleLogCall = async (e) => {
    e.preventDefault();
    if (!activeLeadId) return;
    setSubmitting(true);
    setActionMsg(null);
    try {
      await logLeadCall(activeLeadId, {
        callStatus,
        notes: notes.trim(),
        customerRequirements: customerRequirements.trim(),
        nextFollowupAt: nextFollowupAt ? new Date(nextFollowupAt).toISOString() : null
      });
      setActionMsg({ isError: false, text: 'Call logged and lead status updated.' });
      setNotes('');
      setNextFollowupAt('');
      const refreshed = await getLeadDetail(activeLeadId);
      setLeadDetail(refreshed);
      await loadLeads(statusFilter);
    } catch (err) {
      setActionMsg({ isError: true, text: err.message || 'Could not log call.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleOptOut = async () => {
    if (!activeLeadId) return;
    const reason = window.prompt('Reason for Opt-Out / Do Not Call:', 'Customer requested not to be contacted');
    if (reason === null) return;
    setSubmitting(true);
    setActionMsg(null);
    try {
      await optOutLead(activeLeadId, reason);
      setActionMsg({ isError: false, text: 'Lead marked Opted Out. Further calls and follow-ups are blocked.' });
      const refreshed = await getLeadDetail(activeLeadId);
      setLeadDetail(refreshed);
      await loadLeads(statusFilter);
    } catch (err) {
      setActionMsg({ isError: true, text: err.message || 'Failed to record opt-out.' });
    } finally {
      setSubmitting(false);
    }
  };

  // Real metrics derived strictly from D1 records (zero fake numbers)
  const assignedCount = analytics?.assignedLeads ?? leads.length;
  const callsCompletedCount = analytics?.callsCompleted ?? callLogs.length;
  const interestedCount =
    analytics?.interestedClients ??
    leads.filter((l) => l.status === 'Interested' || l.status === 'Converted').length;
  const convertedCount =
    analytics?.convertedClients ?? leads.filter((l) => l.status === 'Converted').length;
  const pendingFollowUpsCount = analytics?.pendingFollowUps ?? followUps.length;
  const contactedCount =
    analytics?.contactedLeads ?? leads.filter((l) => l.status && l.status !== 'New').length;
  const optedOutCount =
    analytics?.optedOutCount ??
    leads.filter((l) => Number(l.do_not_call) === 1 || l.status === 'Opted Out').length;

  const contactRate = assignedCount > 0 ? Math.round((contactedCount / assignedCount) * 100) : 0;
  const interestRate = contactedCount > 0 ? Math.round((interestedCount / contactedCount) * 100) : 0;
  const conversionRate = assignedCount > 0 ? Math.round((convertedCount / assignedCount) * 100) : 0;

  const statusBreakdown = analytics?.statusBreakdown || {};
  const statusEntries = Object.entries(statusBreakdown).sort((a, b) => b[1] - a[1]);

  return (
    <div id="sales-hub-page" className="space-y-6">
      {/* 1. Dedicated Sales Hub Header */}
      <section className="bg-white rounded-2xl border border-slate-200/90 p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl sm:text-[26px] font-extrabold text-slate-950 tracking-tight">
              Sales Hub
            </h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-purple-50 border border-purple-200 text-purple-800 text-xs font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              Authorized Caller Workspace
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {profile?.fullName ? `${profile.fullName} — ` : ''}
            Manage assigned business leads, log calls and conversation notes, schedule follow-ups, and track real outreach performance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter leads by status"
            className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 focus:bg-white focus:border-purple-600 focus:outline-none"
          >
            <option value="">All Statuses</option>
            <option value="New">New</option>
            <option value="Called">Called</option>
            <option value="Interested">Interested</option>
            <option value="Follow-Up">Follow-Up</option>
            <option value="Converted">Converted</option>
            <option value="Not Interested">Not Interested</option>
            <option value="No Answer">No Answer</option>
            <option value="Opted Out">Opted Out</option>
          </select>
          <button
            type="button"
            onClick={() => loadLeads(statusFilter)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-purple-800 text-white text-xs font-bold cursor-pointer transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </section>

      {workerNotice && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Sales Hub connection notice</div>
            <p className="mt-0.5">{workerNotice}</p>
          </div>
        </div>
      )}

      {/* 2. Primary KPI Summary Cards (100% Actual D1 Records) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
          <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
            <span>Assigned Business Leads</span>
            <ClipboardList className="w-4 h-4 text-purple-700" />
          </div>
          <div className="text-2xl font-black text-slate-950 mt-2">{assignedCount}</div>
          <div className="text-[11px] text-slate-500 mt-1">
            {contactedCount} contacted • {Math.max(0, assignedCount - contactedCount)} new
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
          <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
            <span>Calls Completed</span>
            <PhoneCall className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-2xl font-black text-slate-950 mt-2">{callsCompletedCount}</div>
          <div className="text-[11px] text-slate-500 mt-1">Logged call interactions</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
          <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
            <span>Interested Clients</span>
            <UserCheck className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black text-emerald-700 mt-2">{interestedCount}</div>
          <div className="text-[11px] text-slate-500 mt-1">
            {convertedCount} converted
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
          <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
            <span>Pending Follow-Ups</span>
            <Calendar className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-black text-purple-800 mt-2">{pendingFollowUpsCount}</div>
          <div className="text-[11px] text-slate-500 mt-1">
            {optedOutCount > 0 ? `${optedOutCount} opted out (blocked)` : 'Scheduled callbacks'}
          </div>
        </div>
      </section>

      {/* 3. Assigned Business Leads Table */}
      <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-purple-700" />
              Assigned Business Leads
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Only leads assigned to your account are shown. Contact permissions and Do-Not-Call restrictions are enforced server-side.
            </p>
          </div>
          {statusFilter && (
            <button
              type="button"
              onClick={() => setStatusFilter('')}
              className="text-xs font-bold text-purple-700 hover:underline self-start sm:self-center cursor-pointer"
            >
              Clear filter ({statusFilter})
            </button>
          )}
        </div>

        <div className="p-6">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-slate-500 text-xs font-semibold">
              <Loader2 className="w-4 h-4 animate-spin text-purple-700" />
              Loading assigned business leads...
            </div>
          ) : leads.length === 0 ? (
            <div className="py-10 text-center text-slate-500">
              <PhoneCall className="w-8 h-8 text-slate-300 mx-auto mb-2.5" />
              <p className="text-sm font-bold text-slate-700">
                {statusFilter ? `No leads matching "${statusFilter}"` : 'No assigned business leads yet'}
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                {statusFilter
                  ? 'Try switching the status filter to view your other assigned leads.'
                  : 'Business leads assigned to you by DAKH Admin will appear here with location details and suggested approach strategies.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500">
                    <th className="py-2.5 pr-4">Business</th>
                    <th className="py-2.5 pr-4">Location &amp; Address</th>
                    <th className="py-2.5 pr-4">Number</th>
                    <th className="py-2.5 pr-4">Approach Strategy</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leads.map((lead) => {
                    const isBlocked = Number(lead.do_not_call) === 1 || lead.status === 'Opted Out';
                    const isPermVerified =
                      lead.permission_verified !== undefined
                        ? Boolean(lead.permission_verified)
                        : ['verified', 'granted', 'business_listing'].includes(
                            String(lead.consent_status || lead.contact_permission || '').toLowerCase()
                          );
                    return (
                      <tr key={lead.id} className="hover:bg-slate-50/70">
                        <td className="py-3 pr-4">
                          <div className="font-bold text-slate-900">{lead.business_name}</div>
                          {lead.business_type && (
                            <div className="text-[11px] text-slate-500">{lead.business_type}</div>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-xs text-slate-600 max-w-[220px]">
                          <div className="font-semibold text-slate-800">{lead.location || '—'}</div>
                          {lead.address && <div className="text-[11px] text-slate-500 truncate">{lead.address}</div>}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs font-bold text-slate-800">
                          {isBlocked ? <span className="text-rose-600">Opted Out</span> : (lead.phone || '—')}
                        </td>
                        <td className="py-3 pr-4 text-xs text-slate-600 max-w-[230px]">
                          <span className="line-clamp-2">{lead.suggested_approach || 'Standard intro & discovery'}</span>
                        </td>
                        <td className="py-3 pr-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${statusBadgeClass(lead.status, isBlocked)}`}>
                              {lead.status}
                            </span>
                            {!isBlocked && !isPermVerified && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                                Permission Unverified
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openLeadModal(lead.id)}
                            className="px-3 py-1.5 rounded-lg bg-[#6d28d9] hover:bg-[#5b21b6] text-white text-xs font-bold cursor-pointer transition-colors"
                          >
                            Open Lead
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 4. Pending Follow-Ups & Performance Analytics (2-Column Grid) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Pending Follow-Ups */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/90 overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-slate-100">
            <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-purple-700" />
              Pending Follow-Ups ({followUps.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Upcoming scheduled callbacks sorted by earliest date.
            </p>
          </div>
          <div className="p-6 flex-1">
            {followUps.length === 0 ? (
              <div className="py-8 text-center text-slate-500">
                <Calendar className="w-7 h-7 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-bold text-slate-700">No pending follow-ups</p>
                <p className="text-xs text-slate-500 mt-1">
                  Schedule a follow-up date when logging a call to keep your pipeline on track.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                {followUps.map((f) => (
                  <div
                    key={f.id}
                    className="p-3.5 rounded-xl border border-slate-200/80 bg-slate-50/70 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-extrabold text-slate-900 truncate">
                        {f.business_name || `Lead #${f.lead_id}`}
                      </div>
                      <div className="text-[11px] font-semibold text-purple-700 inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {f.scheduled_at
                          ? new Date(f.scheduled_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
                          : 'Scheduled'}
                      </div>
                      {f.note && <p className="text-xs text-slate-600 line-clamp-2">{f.note}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => openLeadModal(f.lead_id)}
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-purple-300 hover:text-purple-800 text-slate-700 text-[11px] font-bold shrink-0 cursor-pointer"
                    >
                      Open
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Performance Analytics */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/90 overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-slate-100">
            <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-purple-700" />
              Performance Analytics
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live funnel metrics calculated strictly from your assigned leads and logged calls.
            </p>
          </div>
          <div className="p-6 space-y-5 flex-1">
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="text-[11px] font-semibold text-slate-500">Contact Rate</div>
                <div className="text-lg font-black text-slate-950 mt-0.5">{contactRate}%</div>
                <div className="text-[10px] text-slate-400">
                  {contactedCount}/{assignedCount}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="text-[11px] font-semibold text-slate-500">Interest Rate</div>
                <div className="text-lg font-black text-emerald-700 mt-0.5">{interestRate}%</div>
                <div className="text-[10px] text-slate-400">
                  {interestedCount}/{contactedCount}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="text-[11px] font-semibold text-slate-500">Conversion</div>
                <div className="text-lg font-black text-purple-800 mt-0.5">{conversionRate}%</div>
                <div className="text-[10px] text-slate-400">
                  {convertedCount}/{assignedCount}
                </div>
              </div>
            </div>

            {statusEntries.length === 0 ? (
              <div className="py-6 text-center text-slate-500 text-xs">
                Lead status distribution will appear once leads are assigned to your account.
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="text-xs font-bold text-slate-600">Lead Pipeline Breakdown</div>
                {statusEntries.map(([status, count]) => {
                  const pct = assignedCount > 0 ? Math.round((count / assignedCount) * 100) : 0;
                  return (
                    <div key={status} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-700">{status}</span>
                        <span className="font-bold text-slate-900">
                          {count} <span className="text-slate-400 font-medium">({pct}%)</span>
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${STATUS_BAR_STYLES[status] || 'bg-purple-600'}`}
                          style={{ width: `${Math.max(pct, count > 0 ? 4 : 0)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 5. Recent Call History */}
      <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100">
          <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-purple-700" />
            Call History ({callLogs.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Your recent call outcomes, conversation notes, and captured customer requirements.
          </p>
        </div>

        <div className="p-6">
          {callLogs.length === 0 ? (
            <div className="py-8 text-center text-slate-500">
              <MessageSquare className="w-7 h-7 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-700">No calls logged yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Open any assigned lead above to record call status, conversation notes, and requirements.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {callLogs.map((log) => (
                <div
                  key={log.id}
                  className="p-4 rounded-xl bg-slate-50/80 border border-slate-200/80 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold text-slate-900">
                        {log.business_name || `Lead #${log.lead_id}`}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${statusBadgeClass(log.call_status)}`}>
                        {log.call_status}
                      </span>
                      {log.location && <span className="text-[11px] text-slate-500">{log.location}</span>}
                    </div>
                    {log.notes && <p className="text-slate-700 leading-relaxed">{log.notes}</p>}
                    {log.customer_requirements && (
                      <p className="text-purple-800 font-medium">
                        Requirements: {log.customer_requirements}
                      </p>
                    )}
                  </div>
                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                    <span className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {log.created_at
                        ? new Date(log.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
                        : '—'}
                    </span>
                    <button
                      type="button"
                      onClick={() => openLeadModal(log.lead_id)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-purple-300 hover:text-purple-800 text-slate-700 text-[11px] font-bold cursor-pointer"
                    >
                      View Lead
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Lead Call & History Modal */}
      {activeLeadId && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-950">
                  {leadDetail?.lead?.business_name || 'Business Lead Details'}
                </h3>
                <p className="text-xs text-slate-500">
                  {leadDetail?.lead?.business_type || 'Business'} • {leadDetail?.lead?.location || ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveLeadId(null);
                  setLeadDetail(null);
                }}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {detailLoading || !leadDetail ? (
                <div className="py-10 flex justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-purple-700" />
                </div>
              ) : (
                <>
                  {/* Business Overview & Suggested Approach */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                      <div className="flex items-center gap-1.5 font-bold text-slate-900">
                        <Building2 className="w-3.5 h-3.5 text-purple-700" />
                        Contact &amp; Address
                      </div>
                      <div className="text-slate-700">
                        Phone:{' '}
                        <strong className="font-mono">
                          {leadDetail.lead.optedOut ? 'Restricted (Opted Out)' : (leadDetail.lead.phone || '—')}
                        </strong>
                      </div>
                      {leadDetail.lead.email && !leadDetail.lead.optedOut && (
                        <div className="text-slate-600">
                          Email: <strong className="text-slate-800">{leadDetail.lead.email}</strong>
                        </div>
                      )}
                      <div className="text-slate-600 flex items-start gap-1">
                        <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                        <span>{leadDetail.lead.address || leadDetail.lead.location || '—'}</span>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-purple-50/60 border border-purple-200/80 space-y-1.5">
                      <div className="flex items-center gap-1.5 font-bold text-purple-900">
                        <Lightbulb className="w-3.5 h-3.5 text-purple-700" />
                        Suggested Approach Strategy
                      </div>
                      <p className="text-purple-950/80 leading-relaxed">
                        {leadDetail.lead.suggested_approach ||
                          'Introduce DAKH Edu Solutions, ask about their current website/digital needs, and offer a quick demo.'}
                      </p>
                    </div>
                  </div>

                  {actionMsg && (
                    <div
                      className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                        actionMsg.isError
                          ? 'bg-red-50 border border-red-200 text-red-700'
                          : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      }`}
                    >
                      {actionMsg.isError ? <AlertCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                      <span>{actionMsg.text}</span>
                    </div>
                  )}

                  {/* Call Logging Form OR Opted-Out Lock OR Unverified Permission Lock */}
                  {leadDetail.lead.optedOut ? (
                    <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                      <Ban className="w-4 h-4 shrink-0" />
                      <span>This business has opted out / do-not-call is active. Calls and follow-ups are permanently blocked.</span>
                    </div>
                  ) : leadDetail.lead.permissionVerified === false ? (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-3">
                      <div className="font-semibold flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 text-amber-700" />
                        <span>
                          {leadDetail.lead.contactBlockReason ||
                            'Calling is blocked until contact permission is verified by Admin.'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleOptOut}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-bold cursor-pointer"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        Record Opt-Out (DNC)
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleLogCall} className="p-4 rounded-xl border border-slate-200 space-y-3.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">Call Status</label>
                          <select
                            value={callStatus}
                            onChange={(e) => setCallStatus(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-semibold"
                          >
                            {CALL_STATUSES.map((s) => (
                              <option key={s} value={s}>{s}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">
                            Follow-Up Date &amp; Time <span className="font-normal text-slate-400">(Optional)</span>
                          </label>
                          <div className="relative">
                            <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="datetime-local"
                              value={nextFollowupAt}
                              onChange={(e) => setNextFollowupAt(e.target.value)}
                              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm"
                            />
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Conversation Notes</label>
                        <textarea
                          rows={2}
                          required
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder="Summarize what was discussed on the call..."
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Customer Requirements</label>
                        <textarea
                          rows={2}
                          value={customerRequirements}
                          onChange={(e) => setCustomerRequirements(e.target.value)}
                          placeholder="e.g. Needs business website + WhatsApp booking, budget ₹8,000..."
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleOptOut}
                          disabled={submitting}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-bold cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          Record Opt-Out (DNC)
                        </button>
                        <button
                          type="submit"
                          disabled={submitting}
                          className="px-5 py-2.5 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {submitting ? 'Saving...' : 'Save Call Log'}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Per-Lead Call History */}
                  <div className="space-y-2">
                    <h4 className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5 text-purple-700" />
                      Call History ({(leadDetail.callLogs || []).length})
                    </h4>
                    {(leadDetail.callLogs || []).length === 0 ? (
                      <p className="text-xs text-slate-500">No calls logged for this lead yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {leadDetail.callLogs.map((log) => (
                          <div key={log.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-slate-900">{log.call_status}</span>
                              <span className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                {new Date(log.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                              </span>
                            </div>
                            {log.notes && <p className="text-slate-700">{log.notes}</p>}
                            {log.customer_requirements && (
                              <p className="text-purple-800 font-medium">Requirements: {log.customer_requirements}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default WorkspaceSalesHub;
