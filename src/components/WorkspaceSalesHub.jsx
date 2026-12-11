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
  MessageSquare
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

const WorkspaceSalesHub = () => {
  const [leads, setLeads] = useState([]);
  const [followUps, setFollowUps] = useState([]);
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

  const loadLeads = useCallback(async (filterVal = '') => {
    setLoading(true);
    setWorkerNotice(null);
    try {
      const data = await getAssignedLeads(filterVal);
      setLeads(data.leads || []);
      setFollowUps(data.followUps || []);
    } catch (err) {
      setWorkerNotice(err.message || 'Sales Hub Worker is not yet configured with Supabase secrets.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await getAssignedLeads(statusFilter);
        if (!cancelled) {
          setLeads(data.leads || []);
          setFollowUps(data.followUps || []);
          setWorkerNotice(null);
        }
      } catch (err) {
        if (!cancelled) {
          setWorkerNotice(err.message || 'Sales Hub Worker awaiting deployment/secrets.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [statusFilter]);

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

  const interestedCount = leads.filter((l) => l.status === 'Interested' || l.status === 'Converted').length;
  const optedOutCount = leads.filter((l) => Number(l.do_not_call) === 1 || l.status === 'Opted Out').length;

  return (
    <section id="sales-hub-section" className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
            <PhoneCall className="w-4 h-4 text-purple-700" />
            Sales Hub — Assigned Business Leads
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Direct Cloudflare Sales Hub workspace. You only see leads assigned to you; opt-out and contact permissions are strictly enforced.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700"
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
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Compact Stats Bar */}
      <div className="px-6 py-3.5 bg-slate-50/70 border-b border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-xl bg-white border border-slate-200/80">
          <div className="text-slate-500 font-semibold">Assigned Leads</div>
          <div className="text-lg font-black text-slate-950 mt-0.5">{leads.length}</div>
        </div>
        <div className="p-3 rounded-xl bg-white border border-slate-200/80">
          <div className="text-slate-500 font-semibold">Pending Follow-Ups</div>
          <div className="text-lg font-black text-purple-800 mt-0.5">{followUps.length}</div>
        </div>
        <div className="p-3 rounded-xl bg-white border border-slate-200/80">
          <div className="text-slate-500 font-semibold">Interested / Converted</div>
          <div className="text-lg font-black text-emerald-700 mt-0.5">{interestedCount}</div>
        </div>
        <div className="p-3 rounded-xl bg-white border border-slate-200/80">
          <div className="text-slate-500 font-semibold">Opted Out (Blocked)</div>
          <div className="text-lg font-black text-rose-700 mt-0.5">{optedOutCount}</div>
        </div>
      </div>

      {/* Body */}
      <div className="p-6">
        {workerNotice ? (
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 text-xs flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-slate-800">Sales Hub connection notice</div>
              <p className="mt-0.5">{workerNotice}</p>
            </div>
          </div>
        ) : loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-slate-500 text-xs font-semibold">
            <Loader2 className="w-4 h-4 animate-spin text-purple-700" />
            Loading assigned business leads...
          </div>
        ) : leads.length === 0 ? (
          <div className="py-8 text-center text-slate-500">
            <PhoneCall className="w-7 h-7 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-bold text-slate-700">No assigned business leads yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Leads assigned to you by DAKH Admin will appear here with suggested approach strategies.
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
                  <th className="py-2.5 pr-4">Suggested Approach</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leads.map((lead) => {
                  const isBlocked = Number(lead.do_not_call) === 1 || lead.status === 'Opted Out';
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
                      <td className="py-3 pr-4 text-xs text-slate-600 max-w-[220px]">
                        <span className="line-clamp-2">{lead.suggested_approach || 'Standard intro & discovery'}</span>
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            isBlocked
                              ? 'bg-rose-100 text-rose-800'
                              : lead.status === 'Converted' || lead.status === 'Interested'
                                ? 'bg-emerald-100 text-emerald-800'
                                : lead.status === 'Follow-Up'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {lead.status}
                        </span>
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openLeadModal(lead.id)}
                          className="px-3 py-1.5 rounded-lg bg-[#6d28d9] hover:bg-[#5b21b6] text-white text-xs font-bold cursor-pointer"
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
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70"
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

                  {/* Call Logging Form OR Opted-Out Lock */}
                  {leadDetail.lead.optedOut ? (
                    <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                      <Ban className="w-4 h-4 shrink-0" />
                      <span>This business has opted out / do-not-call is active. Calls and follow-ups are permanently blocked.</span>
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

                  {/* Call History */}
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
    </section>
  );
};

export default WorkspaceSalesHub;
