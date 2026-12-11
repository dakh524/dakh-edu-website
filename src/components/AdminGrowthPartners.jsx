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
  Ban
} from 'lucide-react';
import { supabase } from '../lib/supabase';

const AdminGrowthPartners = () => {
  const [partners, setPartners] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'Pending' | 'Approved'
  const [busyId, setBusyId] = useState(null);

  const fetchPartners = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error('Admin session expired. Please sign in again.');
      }

      const res = await fetch('/api/issue-certificate?mode=growth_partners_list', {
        method: 'GET',
        headers: { Authorization: `Bearer ${session.access_token}` }
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load Growth Partners.');
      }

      setPartners(data.partners || []);
    } catch (err) {
      setError(err.message || 'Could not load Growth Partners.');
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
        const res = await fetch('/api/issue-certificate?mode=growth_partners_list', {
          method: 'GET',
          headers: { Authorization: `Bearer ${session.access_token}` }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load Growth Partners.');
        if (!cancelled) {
          setPartners(data.partners || []);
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

  const handleApprove = async (partner) => {
    setBusyId(partner.id);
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
          action: 'growth_partner_approve',
          authUserId: partner.id
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to approve Growth Partner.');
      }

      setNotice(data.message || `Approved ${partner.fullName}.`);
      await fetchPartners();
    } catch (err) {
      setError(err.message || 'Approval failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSuspend = async (partner) => {
    const confirmed = window.confirm(
      `Suspend Growth Partner "${partner.fullName}" (${partner.email})?\n\n` +
      `This will immediately revoke their workspace login access until reactivated.`
    );
    if (!confirmed) return;

    setBusyId(partner.id);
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
          action: 'growth_partner_suspend',
          authUserId: partner.id
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to suspend Growth Partner.');
      }

      setNotice(data.message || `Suspended ${partner.fullName}.`);
      await fetchPartners();
    } catch (err) {
      setError(err.message || 'Suspension failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (partner) => {
    const confirmed = window.confirm(
      `Permanently remove Growth Partner "${partner.fullName}" (${partner.email})?\n\n` +
      `This will delete their account completely from Supabase Authentication and revoke workspace login access.`
    );
    if (!confirmed) return;

    setBusyId(partner.id);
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
          action: 'growth_partner_remove',
          authUserId: partner.id
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to remove Growth Partner.');
      }

      setNotice(data.message || `Removed ${partner.email} from Supabase.`);
      await fetchPartners();
    } catch (err) {
      setError(err.message || 'Removal failed.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingCount = partners.filter((p) => p.status === 'Pending').length;
  const approvedCount = partners.filter((p) => p.status === 'Approved').length;
  const suspendedCount = partners.filter((p) => p.status === 'Suspended').length;

  const filtered = partners.filter((p) => {
    if (statusFilter !== 'all' && p.status !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      String(p.fullName || '').toLowerCase().includes(q) ||
      String(p.email || '').toLowerCase().includes(q) ||
      String(p.college || '').toLowerCase().includes(q) ||
      String(p.phone || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
            <Handshake className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-black text-slate-900 tracking-tight">Growth Partners</h2>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Review registrations, approve workspace access, or remove partner accounts from Supabase.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchPartners}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Summary & Filters */}
      <div className="p-6 bg-slate-50/70 border-b border-slate-200 space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-white border border-slate-200">
            <div className="text-xs font-bold text-slate-500">Total Registered</div>
            <div className="text-2xl font-black text-slate-900 mt-1">{partners.length}</div>
          </div>
          <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200">
            <div className="text-xs font-bold text-amber-800">Pending Approval</div>
            <div className="text-2xl font-black text-amber-900 mt-1">{pendingCount}</div>
          </div>
          <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200">
            <div className="text-xs font-bold text-emerald-700">Approved Partners</div>
            <div className="text-2xl font-black text-emerald-900 mt-1">{approvedCount}</div>
          </div>
          <div className="p-4 rounded-2xl bg-rose-50/70 border border-rose-200">
            <div className="text-xs font-bold text-rose-700">Suspended</div>
            <div className="text-2xl font-black text-rose-900 mt-1">{suspendedCount}</div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, college, mobile, or Gmail..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:border-purple-500"
            />
          </div>

          <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-slate-200 flex-wrap">
            {[
              { id: 'all', label: `All (${partners.length})` },
              { id: 'Pending', label: `Pending (${pendingCount})` },
              { id: 'Approved', label: `Approved (${approvedCount})` },
              { id: 'Suspended', label: `Suspended (${suspendedCount})` }
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  statusFilter === f.id
                    ? 'bg-purple-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Feedback Alerts */}
      {(error || notice) && (
        <div className="px-6 pt-4">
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

      {/* Partner List */}
      <div className="p-6">
        {loading && partners.length === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center text-slate-500 gap-2">
            <Loader2 className="w-6 h-6 animate-spin text-purple-600" />
            <span className="text-sm font-medium">Loading Growth Partners...</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-slate-500">
            <Handshake className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-bold text-slate-700">No Growth Partners found</p>
            <p className="text-xs text-slate-500 mt-1">
              New Growth Partner registrations from /workspace will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((partner) => {
              const isPending = partner.status === 'Pending';
              const isSuspended = partner.status === 'Suspended';
              const isApproved = partner.status === 'Approved';
              const isBusy = busyId === partner.id;
              return (
                <div
                  key={partner.id}
                  className="p-4 sm:p-5 rounded-2xl border border-slate-200 hover:border-purple-200 bg-white flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="text-base font-extrabold text-slate-900">{partner.fullName}</span>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          isPending
                            ? 'bg-amber-100 text-amber-800'
                            : isSuspended
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {isPending ? (
                          <Clock className="w-3 h-3" />
                        ) : isSuspended ? (
                          <Ban className="w-3 h-3" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3" />
                        )}
                        {partner.status}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-slate-400" />
                        {partner.college}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5 text-slate-400" />
                        {partner.phone}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-slate-400" />
                        {partner.email}
                      </span>
                    </div>

                    {partner.registeredAt && (
                      <div className="text-[11px] text-slate-400">
                        Registered: {new Date(partner.registeredAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {(isPending || isSuspended) && (
                      <button
                        type="button"
                        onClick={() => handleApprove(partner)}
                        disabled={isBusy}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        {isSuspended ? 'Reactivate' : 'Approve'}
                      </button>
                    )}

                    {isApproved && (
                      <button
                        type="button"
                        onClick={() => handleSuspend(partner)}
                        disabled={isBusy}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white border border-amber-200 hover:border-amber-600 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Ban className="w-3.5 h-3.5" />}
                        Suspend
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleRemove(partner)}
                      disabled={isBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 hover:border-rose-600 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      Remove
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminGrowthPartners;
