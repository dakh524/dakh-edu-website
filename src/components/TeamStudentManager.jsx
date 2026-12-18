import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import {
  Loader2,
  UserMinus,
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  Plus,
  Mail,
  User,
  BookOpen,
  Lock,
  Key,
  Copy,
  Check,
  RefreshCw,
  X,
  Link2,
  Share2,
  AlertTriangle
} from 'lucide-react';

const TeamStudentManager = () => {
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [actionLoading, setActionLoading] = useState(null);
  const [showAddForm, setShowAddForm] = useState(false);

  const [newInternName, setNewInternName] = useState('');
  const [newInternEmail, setNewInternEmail] = useState('');
  const [newInternDomain, setNewInternDomain] = useState('Web Development');
  const [newInternDuration, setNewInternDuration] = useState('1 Month Masterclass');
  const [newInternStartDate, setNewInternStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [newInternEndDate, setNewInternEndDate] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [createdCredential, setCreatedCredential] = useState(null);

  // Read-only credential audit state (modifies ZERO records)
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditResult, setAuditResult] = useState(null);
  const [clearingLegacy, setClearingLegacy] = useState(false);
  const [auditNotice, setAuditNotice] = useState('');

  // Individual authorized recovery modal state
  const [recoveringStudent, setRecoveringStudent] = useState(null);
  const [recoveryMode, setRecoveryMode] = useState('setup_link'); // 'setup_link' | 'temp_password'
  const [customTempPass, setCustomTempPass] = useState('');
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryOutcome, setRecoveryOutcome] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');

  const domains = [
    'AWS Cloud Foundations',
    'PCB Design',
    'Web Development',
    'Full Stack Development',
    'Generative AI',
    'Vibe Coding'
  ];

  const getAdminAuthHeaders = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session?.access_token || ''}`
    };
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data, error: fetchErr } = await supabase
          .from('students')
          .select('id, auth_id, registration_id, full_name, email, intern_number, domain, duration, start_date, end_date, status, created_at')
          .order('created_at', { ascending: false });

        if (!active) return;
        if (fetchErr) throw fetchErr;
        setStudents(data || []);
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleRunReadOnlyAudit = async () => {
    setAuditLoading(true);
    setError(null);
    setAuditNotice('');
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch('/api/issue-certificate?mode=student_credential_audit', { headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to run credential audit.');
      }
      setAuditResult(data);
    } catch (err) {
      setError(err.message || 'Audit failed.');
    } finally {
      setAuditLoading(false);
    }
  };

  const handleClearLegacyPlaintext = async () => {
    if (
      !window.confirm(
        'Clear stale unused plaintext passwords from public.students for already-synced accounts? This does NOT reset or change any student login password in Supabase Auth.'
      )
    ) {
      return;
    }
    setClearingLegacy(true);
    setError(null);
    setAuditNotice('');
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch('/api/issue-certificate', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'student_clear_legacy_plaintext' })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to clear legacy plaintext values.');
      }
      setAuditNotice(data.message || 'Cleared stale plaintext values.');
      await handleRunReadOnlyAudit();
    } catch (err) {
      setError(err.message || 'Failed to clear legacy plaintext values.');
    } finally {
      setClearingLegacy(false);
    }
  };

  const copyValue = async (key, value) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      setError('Copy failed. Please copy manually.');
    }
  };

  const handleDeleteStudent = async (student) => {
    if (!window.confirm(`Are you sure you want to completely remove access for ${student.full_name}? This will delete their progress.`)) {
      return;
    }

    setActionLoading(student.id);
    try {
      const { error: delErr } = await supabase
        .from('students')
        .delete()
        .eq('id', student.id);

      if (delErr) throw delErr;

      setStudents((prev) => prev.filter((s) => s.id !== student.id));
      alert(`Access revoked for ${student.full_name}`);
    } catch (err) {
      alert('Error revoking access: ' + err.message);
    } finally {
      setActionLoading(null);
    }
  };

  const openRecoveryModal = (student) => {
    setRecoveringStudent(student);
    setRecoveryMode('setup_link');
    setCustomTempPass('');
    setRecoveryOutcome(null);
  };

  const handleSubmitRecovery = async (e) => {
    e.preventDefault();
    if (!recoveringStudent) return;
    setRecoveryBusy(true);
    setError(null);
    setRecoveryOutcome(null);

    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch('/api/issue-certificate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'student_credential_recovery',
          studentId: recoveringStudent.id,
          recoveryMode,
          customPassword: recoveryMode === 'temp_password' ? customTempPass.trim() : ''
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Credential recovery failed.');
      }
      setRecoveryOutcome(data);
      setStudents((prev) =>
        prev.map((s) => (s.id === recoveringStudent.id ? { ...s, auth_id: data.authId || s.auth_id } : s))
      );
      if (auditResult) {
        handleRunReadOnlyAudit();
      }
    } catch (err) {
      setError(err.message || 'Credential recovery failed.');
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleAddIntern = async (e) => {
    e.preventDefault();
    if (!newInternName || !newInternEmail || !newInternDomain) return;
    setIsAdding(true);
    setError(null);
    setCreatedCredential(null);

    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch('/api/issue-certificate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'student_create_manual',
          fullName: newInternName.trim(),
          email: newInternEmail.trim().toLowerCase(),
          domain: newInternDomain,
          duration: newInternDuration,
          startDate: newInternStartDate || null,
          endDate: newInternEndDate || null
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to add intern.');
      }

      if (data.student) {
        setStudents((prev) => [data.student, ...prev]);
      }
      setCreatedCredential(data);
      setNewInternName('');
      setNewInternEmail('');
      setNewInternDomain('Web Development');
      setNewInternDuration('1 Month Masterclass');
      setNewInternEndDate('');
    } catch (err) {
      setError('Failed to add intern: ' + err.message);
    } finally {
      setIsAdding(false);
    }
  };

  const auditByStudentId = new Map(
    (auditResult?.accounts || []).map((a) => [a.studentId, a])
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12">
        <Loader2 className="w-8 h-8 animate-spin text-purple-600" />
      </div>
    );
  }

  return (
    <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-200 space-y-5">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h3 className="text-xl font-black text-gray-900">Intern Management</h3>
          <p className="text-gray-500 text-sm">
            Supabase Auth is the single source of truth. Plaintext passwords are never stored or displayed.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={auditLoading}
            onClick={handleRunReadOnlyAudit}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl font-bold text-xs transition-colors cursor-pointer disabled:opacity-50"
          >
            {auditLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 text-purple-700" />}
            Audit Credential Sync
          </button>
          <button
            type="button"
            onClick={() => {
              setShowAddForm(!showAddForm);
              setCreatedCredential(null);
            }}
            className="flex items-center gap-2 px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl font-bold text-sm transition-colors shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {showAddForm ? 'Close Form' : 'Add Intern'}
          </button>
          <div className="bg-purple-50 text-purple-700 px-4 py-1.5 rounded-full text-sm font-bold">
            Total Active: {students.length}
          </div>
        </div>
      </div>

      {/* Read-Only Credential Audit Summary */}
      {auditResult?.summary && (
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
              <ShieldCheck className="w-4 h-4 text-purple-700" />
              Read-Only Credential Sync Audit (Zero Records Modified)
            </div>
            <button
              type="button"
              onClick={() => setAuditResult(null)}
              className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <div className="p-2.5 rounded-xl bg-white border border-slate-200">
              <div className="text-slate-500">Healthy</div>
              <div className="text-lg font-black text-emerald-700">{auditResult.summary.healthy}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-white border border-slate-200">
              <div className="text-slate-500">Needs Attention</div>
              <div className="text-lg font-black text-amber-700">{auditResult.summary.mismatchedTotal}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-white border border-slate-200">
              <div className="text-slate-500">Missing Auth</div>
              <div className="text-lg font-black text-rose-700">{auditResult.summary.missingAuthAccount + auditResult.summary.brokenAuthLink}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-white border border-slate-200">
              <div className="text-slate-500">Email Drift</div>
              <div className="text-lg font-black text-purple-700">{auditResult.summary.emailMismatch}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-white border border-slate-200">
              <div className="text-slate-500">Legacy Plaintext</div>
              <div className="text-lg font-black text-slate-700">{auditResult.summary.legacyPlaintextPresent}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-[11px] text-slate-600">
              Use <strong>Recover Credentials</strong> on any individual flagged intern below. No bulk password resets are performed.
            </p>
            {auditResult.summary.legacyPlaintextPresent > 0 && (
              <button
                type="button"
                disabled={clearingLegacy}
                onClick={handleClearLegacyPlaintext}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 shrink-0"
              >
                {clearingLegacy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                Clear {auditResult.summary.legacyPlaintextPresent} Legacy Plaintext (Safe)
              </button>
            )}
          </div>
          {auditNotice && (
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
              {auditNotice}
            </div>
          )}
        </div>
      )}

      {showAddForm && (
        <div className="bg-slate-50 p-6 rounded-2xl border border-slate-200 space-y-4">
          <h4 className="font-bold text-gray-900 flex items-center gap-2">
            <User className="w-4 h-4 text-purple-600" />
            Add New Intern Account (Server-Side Supabase Auth)
          </h4>
          <form onSubmit={handleAddIntern} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Full Name</label>
              <div className="relative">
                <User className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
                <input
                  type="text"
                  required
                  value={newInternName}
                  onChange={(e) => setNewInternName(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm focus:border-purple-500 outline-none bg-white"
                  placeholder="Student Name"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Email Address</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
                <input
                  type="email"
                  required
                  value={newInternEmail}
                  onChange={(e) => setNewInternEmail(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm focus:border-purple-500 outline-none bg-white"
                  placeholder="student@example.com"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Domain</label>
              <div className="relative">
                <BookOpen className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
                <select
                  value={newInternDomain}
                  onChange={(e) => setNewInternDomain(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm focus:border-purple-500 outline-none bg-white"
                >
                  {domains.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Duration</label>
              <select
                value={newInternDuration}
                onChange={(e) => setNewInternDuration(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm focus:border-purple-500 outline-none bg-white"
              >
                <option value="15 Days">15 Days</option>
                <option value="1 Month Masterclass">1 Month (30 Days)</option>
                <option value="2 Months">2 Months (60 Days)</option>
                <option value="3 Months">3 Months (90 Days)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Start Date</label>
              <input
                type="date"
                value={newInternStartDate}
                onChange={(e) => setNewInternStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm focus:border-purple-500 outline-none bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">End Date</label>
              <input
                type="date"
                value={newInternEndDate}
                onChange={(e) => setNewInternEndDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm focus:border-purple-500 outline-none bg-white"
              />
            </div>
            <div className="md:col-span-2 lg:col-span-3 flex justify-end">
              <button
                type="submit"
                disabled={isAdding}
                className="px-6 py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl font-bold text-sm transition-colors cursor-pointer disabled:opacity-50"
              >
                {isAdding ? 'Creating Account...' : 'Create Intern Account'}
              </button>
            </div>
          </form>

          {createdCredential && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2 text-xs text-emerald-900">
              <div className="font-extrabold">{createdCredential.message}</div>
              {createdCredential.initialPassword && (
                <div className="flex flex-wrap items-center gap-2">
                  <span>One-Time Initial Password (shown once):</span>
                  <code className="px-2.5 py-1 bg-white border border-emerald-300 rounded font-mono font-black text-slate-900 select-all">
                    {createdCredential.initialPassword}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyValue('created-pass', createdCredential.initialPassword)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-emerald-300 font-bold cursor-pointer"
                  >
                    {copiedKey === 'created-pass' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedKey === 'created-pass' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}
              {createdCredential.setupLink && (
                <div className="flex flex-wrap items-center gap-2">
                  <span>Secure Password Setup Link:</span>
                  <button
                    type="button"
                    onClick={() => copyValue('created-link', createdCredential.setupLink)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-700 text-white font-bold cursor-pointer"
                  >
                    {copiedKey === 'created-link' ? <Check className="w-3 h-3" /> : <Link2 className="w-3 h-3" />}
                    {copiedKey === 'created-link' ? 'Link Copied' : 'Copy Setup Link'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl flex items-center gap-3 font-medium text-sm">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-bold text-slate-400 uppercase tracking-wider">
              <th className="py-3 px-4">Student Details</th>
              <th className="py-3 px-4">Intern ID, Domain &amp; Auth Status</th>
              <th className="py-3 px-4">Validity</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {students.length === 0 ? (
              <tr>
                <td colSpan="4" className="py-8 text-center text-slate-500 font-medium">No interns found.</td>
              </tr>
            ) : (
              students.map((student) => {
                const isExpired = student.end_date && new Date() > new Date(student.end_date);
                const auditItem = auditByStudentId.get(student.id);
                const hasAuditIssue = Boolean(auditItem && auditItem.issues.length > 0);
                return (
                  <tr key={student.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="py-4 px-4">
                      <div className="font-bold text-gray-900">{student.full_name}</div>
                      <div className="text-sm text-gray-500">{student.email}</div>
                    </td>
                    <td className="py-4 px-4">
                      <div className="text-sm font-semibold text-purple-600 bg-purple-50 inline-block px-2 py-0.5 rounded-lg mb-1">
                        {student.intern_number || 'Pending ID'}
                      </div>
                      <div className="text-xs text-slate-500 font-medium">{student.domain}</div>

                      <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                        {hasAuditIssue ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                            <AlertTriangle className="w-3 h-3" />
                            {auditItem.issues.join(', ')}
                          </span>
                        ) : student.auth_id ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <ShieldCheck className="w-3 h-3" />
                            Supabase Auth Synced
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                            <AlertTriangle className="w-3 h-3" />
                            Auth Not Linked
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => openRecoveryModal(student)}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-800 bg-purple-50 hover:bg-purple-100 border border-purple-200 px-2 py-0.5 rounded-md transition-colors cursor-pointer"
                        >
                          <Key className="w-3 h-3" />
                          Recover Credentials
                        </button>
                      </div>

                      {student.end_date && (
                        <div className="text-[10px] text-slate-400 mt-1 font-medium tracking-wide">
                          Ends: {student.end_date}
                        </div>
                      )}
                    </td>
                    <td className="py-4 px-4">
                      {isExpired ? (
                        <div className="flex flex-col gap-1 w-fit">
                          <div className="flex items-center gap-1.5 text-red-600 bg-red-50 px-2 py-1 rounded-lg text-xs font-bold border border-red-200">
                            <Lock className="w-3.5 h-3.5" />
                            Expired
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 text-emerald-600 bg-emerald-50 w-fit px-2 py-1 rounded-lg text-xs font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {student.status || 'Active'}
                        </div>
                      )}
                    </td>
                    <td className="py-4 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteStudent(student)}
                        disabled={actionLoading === student.id}
                        className="inline-flex items-center gap-2 px-3 py-2 bg-red-50 hover:bg-red-100 text-red-600 font-bold rounded-xl transition-colors text-sm disabled:opacity-50 cursor-pointer"
                        title="Revoke login access and delete progress"
                      >
                        {actionLoading === student.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <UserMinus className="w-4 h-4" />
                        )}
                        Revoke Access
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Individual Authorized Credential Recovery Modal */}
      {recoveringStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-lg shadow-2xl border border-slate-200 space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center">
                  <Key className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-gray-900 text-base">Individual Credential Recovery</h4>
                  <p className="text-xs text-gray-500">
                    {recoveringStudent.full_name} ({recoveringStudent.email})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRecoveringStudent(null)}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitRecovery} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryMode('setup_link');
                    setRecoveryOutcome(null);
                  }}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    recoveryMode === 'setup_link'
                      ? 'bg-purple-50 border-purple-500 text-purple-950'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="text-xs font-extrabold flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-purple-700" />
                    Email Password Setup Link (Safe)
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Preserves existing password. Emails a single-use setup link directly to the verified student email.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setRecoveryMode('temp_password');
                    setRecoveryOutcome(null);
                  }}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    recoveryMode === 'temp_password'
                      ? 'bg-purple-50 border-purple-500 text-purple-950'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="text-xs font-extrabold flex items-center gap-1.5">
                    <RefreshCw className="w-3.5 h-3.5 text-purple-700" />
                    Set Permanent Password
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Valid until internship end date{recoveringStudent.end_date ? ` (${recoveringStudent.end_date})` : ''}. Synced &amp; verified directly in Supabase Auth.
                  </p>
                </button>
              </div>

              {recoveryMode === 'temp_password' && (
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Custom Password (Optional — leave blank to auto-generate)
                  </label>
                  <input
                    type="text"
                    value={customTempPass}
                    onChange={(e) => setCustomTempPass(e.target.value)}
                    placeholder="Leave blank for secure random password (8+ chars)"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono focus:border-purple-600 outline-none"
                  />
                </div>
              )}

              {recoveryOutcome && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2.5 text-xs text-emerald-950">
                  <div className="font-bold">{recoveryOutcome.message}</div>
                  {recoveryOutcome.temporaryPassword && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code className="px-3 py-1.5 rounded-lg bg-white border border-emerald-300 font-mono text-sm font-black text-slate-950 select-all">
                        {recoveryOutcome.temporaryPassword}
                      </code>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => copyValue('rec-pass', recoveryOutcome.temporaryPassword)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 font-bold cursor-pointer"
                        >
                          {copiedKey === 'rec-pass' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedKey === 'rec-pass' ? 'Copied' : 'Copy'}
                        </button>
                        <a
                          href={`https://wa.me/?text=${encodeURIComponent(
                            `Hi ${recoveringStudent.full_name},\n\nYour DAKH Student Portal login details (valid until your internship end date${recoveringStudent.end_date ? `: ${recoveringStudent.end_date}` : ''}):\nWebsite: https://www.dakhedusolutions.in/student/login\nIntern ID: ${recoveringStudent.intern_number || recoveringStudent.email}\nPassword: ${recoveryOutcome.temporaryPassword}\n\nWorks on both the website and DAKH Intern Android App.`
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          WhatsApp
                        </a>
                      </div>
                    </div>
                  )}
                  {recoveryOutcome.setupLink && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => copyValue('rec-link', recoveryOutcome.setupLink)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer"
                      >
                        {copiedKey === 'rec-link' ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
                        {copiedKey === 'rec-link' ? 'Setup Link Copied' : 'Copy Password Setup Link'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRecoveringStudent(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={recoveryBusy}
                  className="px-5 py-2 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {recoveryBusy
                    ? 'Processing...'
                    : recoveryMode === 'setup_link'
                      ? 'Send Setup Email to Student'
                      : 'Set Permanent Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default TeamStudentManager;
