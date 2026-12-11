import { useState, useEffect, useCallback } from 'react';
import {
  X,
  ShieldCheck,
  RefreshCw,
  Trash2,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  UserX,
  Lock,
  Loader2
} from 'lucide-react';
import { supabase } from '../lib/supabase';

const AdminAuthCleanupModal = ({ isOpen, onClose }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [preview, setPreview] = useState(null);
  const [activeTab, setActiveTab] = useState('eligible'); // 'eligible' | 'protected' | 'failed'
  const [busyUserId, setBusyUserId] = useState(null);

  const loadDryRunPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotice(null);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error('Admin session expired. Please sign in again.');
      }

      const res = await fetch('/api/issue-certificate?mode=auth_cleanup_preview', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${session.access_token}`
        }
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load dry-run preview.');
      }

      setPreview(data);
    } catch (err) {
      setError(err.message || 'Unable to inspect eligible Auth accounts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) throw new Error('Admin session expired. Please sign in again.');
        const res = await fetch('/api/issue-certificate?mode=auth_cleanup_preview', {
          method: 'GET',
          headers: { Authorization: `Bearer ${session.access_token}` }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load dry-run preview.');
        if (!cancelled) {
          setPreview(data);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Unable to inspect eligible Auth accounts.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const handleCleanupSingle = async (item) => {
    const confirmed = window.confirm(
      `Remove Supabase Auth login for ${item.fullName} (${item.email})?\n\n` +
      `Certificate ID: ${item.certificateId || 'Issued'}\n` +
      `All student details, internship records, submissions, payments, and certificate verification will remain intact.`
    );
    if (!confirmed) return;

    setBusyUserId(item.authUserId);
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
          action: 'auth_cleanup_execute',
          authUserId: item.authUserId,
          confirmDryRunReviewed: true
        })
      });

      const data = await res.json().catch(() => ({}));
      const firstResult = data.results?.[0];
      if (!res.ok || !firstResult?.success) {
        throw new Error(firstResult?.error || data.error || 'Cleanup failed and was logged for retry.');
      }

      setNotice(firstResult.message || `Removed Auth account for ${item.email}.`);
      await loadDryRunPreview();
    } catch (err) {
      setError(err.message || 'Cleanup failed.');
      await loadDryRunPreview();
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRetryFailed = async (log) => {
    setBusyUserId(log.authUserId || log.logId);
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
          action: 'auth_cleanup_retry',
          authUserId: log.authUserId,
          logId: log.logId,
          previousAttempts: log.attempts || 1
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Retry failed.');
      }

      setNotice(data.message || `Retry succeeded for ${log.email}.`);
      await loadDryRunPreview();
    } catch (err) {
      setError(err.message || 'Retry failed.');
      await loadDryRunPreview();
    } finally {
      setBusyUserId(null);
    }
  };

  if (!isOpen) return null;

  const summary = preview?.summary || {
    totalAuthUsersScanned: 0,
    eligibleCount: 0,
    protectedOrSkippedCount: 0,
    failedRetryableCount: 0
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 leading-snug">
                Completed Intern Auth Cleanup
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Dry-run preview first. Only removes Supabase Auth logins for completed interns with issued certificates — all records stay preserved.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadDryRunPreview}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh Preview
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/60"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Summary Strip */}
        <div className="px-6 py-4 bg-white border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-xs font-semibold text-slate-500">Auth Accounts Scanned</div>
            <div className="text-xl font-black text-slate-900 mt-0.5">{summary.totalAuthUsersScanned}</div>
          </div>
          <div className="p-3 rounded-xl bg-purple-50 border border-purple-200">
            <div className="text-xs font-semibold text-purple-700">Eligible for Cleanup</div>
            <div className="text-xl font-black text-purple-900 mt-0.5">{summary.eligibleCount}</div>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
            <div className="text-xs font-semibold text-emerald-700">Protected / Skipped</div>
            <div className="text-xl font-black text-emerald-900 mt-0.5">{summary.protectedOrSkippedCount}</div>
          </div>
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
            <div className="text-xs font-semibold text-amber-800">Failed (Retryable)</div>
            <div className="text-xl font-black text-amber-900 mt-0.5">{summary.failedRetryableCount}</div>
          </div>
        </div>

        {/* Alerts */}
        {(error || notice) && (
          <div className="px-6 pt-4">
            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {notice && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{notice}</span>
              </div>
            )}
          </div>
        )}

        {/* Tabs */}
        <div className="px-6 pt-4 border-b border-slate-200 flex items-center gap-2">
          {[
            { id: 'eligible', label: `Eligible (${summary.eligibleCount})` },
            { id: 'protected', label: `Protected & Skipped (${summary.protectedOrSkippedCount})` },
            { id: 'failed', label: `Failed / Retry (${summary.failedRetryableCount})` }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-colors ${
                activeTab === tab.id
                  ? 'border-purple-600 text-purple-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto flex-1 space-y-3">
          {loading && !preview ? (
            <div className="py-12 flex flex-col items-center justify-center text-slate-500 gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-purple-600" />
              <span className="text-sm font-medium">Running read-only dry-run audit...</span>
            </div>
          ) : activeTab === 'eligible' ? (
            (preview?.eligible || []).length === 0 ? (
              <div className="py-10 text-center text-slate-500">
                <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                <p className="text-sm font-bold text-slate-700">No eligible Auth accounts pending cleanup</p>
                <p className="text-xs text-slate-500 mt-1">
                  All completed interns with issued certificates have already been cleaned up, or still hold an active role.
                </p>
              </div>
            ) : (
              (preview?.eligible || []).map((item) => (
                <div
                  key={item.authUserId}
                  className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-slate-900 text-sm">{item.fullName}</span>
                      {item.internNumber && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-purple-100 text-purple-700">
                          {item.internNumber}
                        </span>
                      )}
                      {item.certificateId && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                          Cert: {item.certificateId}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mt-1 truncate">{item.email}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {item.domain || 'Internship'} {item.endDate ? `• Ended ${item.endDate}` : ''}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCleanupSingle(item)}
                    disabled={busyUserId === item.authUserId}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-red-700 text-white text-xs font-bold transition-colors disabled:opacity-50 shrink-0"
                  >
                    {busyUserId === item.authUserId ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <UserX className="w-3.5 h-3.5" />
                    )}
                    Remove Auth Login
                  </button>
                </div>
              ))
            )
          ) : activeTab === 'protected' ? (
            (preview?.protectedOrSkipped || []).length === 0 ? (
              <p className="text-sm text-slate-500 text-center py-8">No protected accounts found.</p>
            ) : (
              (preview?.protectedOrSkipped || []).map((item) => (
                <div
                  key={item.authUserId}
                  className="p-3.5 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="font-bold text-slate-900 text-sm truncate">{item.fullName}</span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                        {item.reason}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">{item.email}</p>
                    <p className="text-[11px] text-slate-600 mt-0.5">{item.message}</p>
                  </div>
                </div>
              ))
            )
          ) : (preview?.failedRetryable || []).length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">No failed cleanup operations recorded.</p>
          ) : (
            (preview?.failedRetryable || []).map((log) => (
              <div
                key={log.logId || log.authUserId}
                className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 text-sm">{log.email}</div>
                  <p className="text-xs text-red-700 mt-0.5">{log.errorMessage}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Attempts: {log.attempts} {log.certificateId ? `• Cert: ${log.certificateId}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleRetryFailed(log)}
                  disabled={busyUserId === (log.authUserId || log.logId)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shrink-0 disabled:opacity-50"
                >
                  {busyUserId === (log.authUserId || log.logId) ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  Retry Cleanup
                </button>
              </div>
            ))
          )}
        </div>

        {/* Footer Safety Note */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-600">
          <span>
            Safety Guarantee: Student profiles, registrations, payments, submissions, and certificate verification are never deleted.
          </span>
          <Trash2 className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:block" />
        </div>
      </div>
    </div>
  );
};

export default AdminAuthCleanupModal;
