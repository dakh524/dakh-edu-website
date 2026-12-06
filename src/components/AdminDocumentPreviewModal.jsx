import { useState, useEffect, useCallback, useRef } from 'react';
import {
  X,
  FileText,
  Award,
  RefreshCw,
  Download,
  Send,
  Save,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Calendar
} from 'lucide-react';
import { supabase } from '../lib/supabase';

const ACTIVE_DOMAINS = [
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

function toInputDate(val, fallbackToday = false) {
  if (!val) return fallbackToday ? new Date().toISOString().split('T')[0] : '';
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return fallbackToday ? new Date().toISOString().split('T')[0] : '';
}

function computeInclusiveEndYMD(startYmd, durationStr) {
  if (!startYmd || !/^\d{4}-\d{2}-\d{2}$/.test(startYmd)) return '';
  const match = String(durationStr || '').match(/(\d+)/);
  if (!match) return '';
  const days = parseInt(match[1], 10);
  if (!days || days <= 0) return '';
  const [y, m, d] = startYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days - 1);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function deriveCertIdPreview(internNumber) {
  if (!internNumber) return 'Not Assigned';
  const trimmed = internNumber.trim();
  if (/(^|\/)INT(\/|$)/i.test(trimmed)) return trimmed.replace(/(^|\/)INT(\/|$)/i, '$1CERT$2');
  if (/(^|\/)INTERN(\/|$)/i.test(trimmed)) return trimmed.replace(/(^|\/)INTERN(\/|$)/i, '$1CERT$2');
  return trimmed;
}

/**
 * Unified Admin-Only Document Editor & Live PDF Preview Modal
 * Supports:
 *  - docType === 'offer'       (Official 2-Page Offer Letter with Admin-editable Issue Date & all 11 fields)
 *  - docType === 'certificate' (Official 2-Page Completion Certificate with Admin-editable Issue Date, Project Title & QR)
 */
const AdminDocumentPreviewModal = ({
  reg,
  docType = 'offer',
  onClose,
  onSuccess
}) => {
  const isOffer = docType === 'offer';
  const blobUrlRef = useRef(null);

  const [form, setForm] = useState(() => ({
    fullName: reg?.full_name || '',
    internNumber: reg?.intern_number || '',
    college: reg?.college || '',
    department: reg?.department || '',
    domain: reg?.domain || '',
    mode: reg?.mode || (String(reg?.plan_name || '').toLowerCase().includes('offline') ? 'Offline' : 'Online'),
    internshipDuration: reg?.internship_duration || '30 Days',
    startDate: toInputDate(reg?.start_date, false),
    endDate: toInputDate(reg?.end_date, false),
    dateOfApplication: toInputDate(reg?.created_at, true),
    issueDate: isOffer
      ? toInputDate(reg?.approval_email_sent_at, true)
      : toInputDate(reg?.cert_email_sent_at, true),
    projectTitle: `${reg?.domain || 'Internship'} Capstone Project`
  }));

  const [previewUrl, setPreviewUrl] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [warnings, setWarnings] = useState([]);
  const [savingDb, setSavingDb] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null); // { type: 'success'|'error', text, verificationUrl? }

  // Cleanup blob URL on unmount
  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        window.URL.revokeObjectURL(blobUrlRef.current);
      }
    };
  }, []);

  // Pre-load student's selected project title for Certificate mode
  useEffect(() => {
    if (isOffer || !reg?.id) return;
    let active = true;
    supabase
      .from('students')
      .select('selected_project')
      .eq('registration_id', reg.id)
      .maybeSingle()
      .then(({ data }) => {
        if (active && data?.selected_project) {
          setForm((prev) => ({ ...prev, projectTitle: data.selected_project }));
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [isOffer, reg?.id]);

  const updateField = (key, value) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if ((key === 'startDate' || key === 'internshipDuration') && next.startDate && next.internshipDuration) {
        const autoEnd = computeInclusiveEndYMD(next.startDate, next.internshipDuration);
        if (autoEnd) next.endDate = autoEnd;
      }
      return next;
    });
  };

  const fetchPdfBlob = useCallback(async (currentForm, modeFlag = 'preview') => {
    const { data: { session } } = await supabase.auth.getSession();
    const token = session?.access_token || '';

    if (isOffer) {
      const res = await fetch('/api/download-offer-letter', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          id: reg.id,
          fullName: currentForm.fullName,
          internNumber: currentForm.internNumber,
          college: currentForm.college,
          department: currentForm.department,
          domain: currentForm.domain,
          mode: currentForm.mode,
          internshipDuration: currentForm.internshipDuration,
          startDate: currentForm.startDate || null,
          endDate: currentForm.endDate || null,
          dateOfApplication: currentForm.dateOfApplication || null,
          issueDate: currentForm.issueDate || null,
          inline: modeFlag === 'preview'
        })
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}: Failed to generate Offer Letter PDF`);
      }

      const blob = await res.blob();
      return { blob, warnings: [] };
    } else {
      const res = await fetch('/api/issue-certificate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          registrationId: reg.id,
          fullName: currentForm.fullName,
          internNumber: currentForm.internNumber,
          college: currentForm.college,
          domain: currentForm.domain,
          mode: currentForm.mode,
          internshipDuration: currentForm.internshipDuration,
          startDate: currentForm.startDate || null,
          endDate: currentForm.endDate || null,
          projectTitle: currentForm.projectTitle,
          issueDate: currentForm.issueDate || null,
          preview: modeFlag === 'preview',
          downloadOnly: modeFlag === 'download'
        })
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}: Failed to generate Certificate PDF`);
      }

      let parsedWarnings = [];
      const wHeader = res.headers.get('X-Certificate-Warnings');
      if (wHeader) {
        try {
          parsedWarnings = JSON.parse(decodeURIComponent(wHeader));
        } catch {}
      }

      const blob = await res.blob();
      return { blob, warnings: Array.isArray(parsedWarnings) ? parsedWarnings : [] };
    }
  }, [isOffer, reg.id]);

  const handleRefreshPreview = useCallback(async (overrideForm = null) => {
    const targetForm = overrideForm || form;
    setPreviewLoading(true);
    setPreviewError('');
    setWarnings([]);
    try {
      const { blob, warnings: nextWarnings } = await fetchPdfBlob(targetForm, 'preview');
      if (blobUrlRef.current) {
        window.URL.revokeObjectURL(blobUrlRef.current);
      }
      const url = window.URL.createObjectURL(blob);
      blobUrlRef.current = url;
      setPreviewUrl(url);
      setWarnings(nextWarnings);
    } catch (err) {
      setPreviewError(err.message || 'Unable to generate PDF preview.');
    } finally {
      setPreviewLoading(false);
    }
  }, [fetchPdfBlob, form]);

  // Auto-generate initial live preview when modal opens
  useEffect(() => {
    handleRefreshPreview(form);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSaveToDb = async () => {
    setSavingDb(true);
    setStatusMessage(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/download-offer-letter', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({
          id: reg.id,
          fullName: form.fullName,
          internNumber: form.internNumber,
          college: form.college,
          department: form.department,
          domain: form.domain,
          mode: form.mode,
          internshipDuration: form.internshipDuration,
          startDate: form.startDate || null,
          endDate: form.endDate || null,
          dateOfApplication: form.dateOfApplication || null,
          issueDate: isOffer ? (form.issueDate || null) : undefined,
          saveToDb: true,
          saveOnly: true
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save details');
      }
      setStatusMessage({ type: 'success', text: 'Edited details saved to database!' });
      if (onSuccess) onSuccess();
      await handleRefreshPreview();
    } catch (err) {
      setStatusMessage({ type: 'error', text: err.message });
    } finally {
      setSavingDb(false);
    }
  };

  const handleDownloadPdf = async () => {
    setDownloading(true);
    setStatusMessage(null);
    try {
      const { blob, warnings: nextWarnings } = await fetchPdfBlob(form, 'download');
      setWarnings(nextWarnings);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = (form.fullName || 'Intern').replace(/[^a-zA-Z0-9]/g, '_');
      a.href = url;
      a.download = isOffer
        ? `DAKH_Offer_Letter_${safeName}.pdf`
        : `DAKH_Certificate_${safeName}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setStatusMessage({ type: 'error', text: err.message || 'Download failed.' });
    } finally {
      setDownloading(false);
    }
  };

  const handleSaveAndSendEmail = async (forceDespiteWarnings = false) => {
    setSendingEmail(true);
    setStatusMessage(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token || '';

      if (isOffer) {
        // 1. Save Admin's edited fields & Issue Date to DB first
        const saveRes = await fetch('/api/download-offer-letter', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            id: reg.id,
            fullName: form.fullName,
            internNumber: form.internNumber,
            college: form.college,
            department: form.department,
            domain: form.domain,
            mode: form.mode,
            internshipDuration: form.internshipDuration,
            startDate: form.startDate || null,
            endDate: form.endDate || null,
            dateOfApplication: form.dateOfApplication || null,
            issueDate: form.issueDate || null,
            saveToDb: true,
            saveOnly: true
          })
        });
        const saveData = await saveRes.json().catch(() => ({}));
        if (!saveRes.ok || !saveData.success) {
          throw new Error(saveData.error || 'Failed to save Offer Letter details');
        }

        // 2. Dispatch Stage 2 PAYMENT_APPROVED Offer Letter email with Admin's exact Issue Date & details
        const mailRes = await fetch('/api/resend-email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            registrationId: reg.id,
            eventType: 'PAYMENT_APPROVED',
            fullName: form.fullName,
            internNumber: form.internNumber,
            college: form.college,
            department: form.department,
            domain: form.domain,
            mode: form.mode,
            internshipDuration: form.internshipDuration,
            startDate: form.startDate || null,
            endDate: form.endDate || null,
            dateOfApplication: form.dateOfApplication || null,
            issueDate: form.issueDate || null
          })
        });
        const mailData = await mailRes.json().catch(() => ({}));
        if (!mailRes.ok || !mailData.success) {
          throw new Error(mailData.error || 'Failed to dispatch Offer Letter email');
        }

        setStatusMessage({
          type: 'success',
          text: `Official Offer Letter (Issue Date: ${form.issueDate}) saved & emailed to ${reg.email}!`
        });
        if (onSuccess) onSuccess();
      } else {
        // Certificate Mode: Approve project, persist edits + custom Issue Date, & dispatch Stage 4 email
        const res = await fetch('/api/issue-certificate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            registrationId: reg.id,
            fullName: form.fullName,
            internNumber: form.internNumber,
            college: form.college,
            domain: form.domain,
            mode: form.mode,
            internshipDuration: form.internshipDuration,
            startDate: form.startDate || null,
            endDate: form.endDate || null,
            projectTitle: form.projectTitle,
            issueDate: form.issueDate || null,
            forceDespiteWarnings
          })
        });

        const data = await res.json().catch(() => ({}));
        if (res.status === 422 && data.code === 'TEXT_OVERFLOW_WARNING') {
          setWarnings(data.warnings || [data.error]);
          setStatusMessage({
            type: 'error',
            text: 'Layout validation warning detected. Shorten text or review preview before forcing send.'
          });
          return;
        }

        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to issue & email Certificate');
        }

        setStatusMessage({
          type: 'success',
          text: `Certificate ${data.certificateId} (Issue Date: ${data.issueDate}) saved & emailed to ${reg.email}!`,
          verificationUrl: data.verificationUrl
        });
        if (onSuccess) onSuccess();
      }
    } catch (err) {
      setStatusMessage({ type: 'error', text: err.message });
    } finally {
      setSendingEmail(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white rounded-3xl w-full max-w-6xl h-[92vh] shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Top Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4 bg-gradient-to-r from-purple-50/80 via-white to-orange-50/60 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-10 h-10 rounded-2xl text-white flex items-center justify-center shadow-sm shrink-0 ${
              isOffer ? 'bg-gradient-to-tr from-indigo-600 to-purple-600' : 'bg-gradient-to-tr from-[#620866] to-orange-500'
            }`}>
              {isOffer ? <FileText className="w-5 h-5" /> : <Award className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base sm:text-lg font-black text-slate-900 truncate">
                  {isOffer ? 'Offer Letter Editor & Live PDF Preview' : 'Completion Certificate Editor & Live PDF Preview'}
                </h3>
                {!isOffer && form.internNumber && (
                  <span className="text-[11px] font-mono font-extrabold bg-purple-100 text-[#620866] px-2.5 py-0.5 rounded-full border border-purple-200">
                    {deriveCertIdPreview(form.internNumber)}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 font-medium truncate">
                Edit any field including Issue Date, preview the real 2-page PDF live, then download or email.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Main 2-Column Body: Editable Form (Left) + Live PDF Preview (Right) */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-hidden">
          {/* LEFT: Full Editable Fields Panel */}
          <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-slate-200 overflow-y-auto p-5 space-y-4 bg-slate-50/40">
            {/* Highlighted Admin Issue Date Control */}
            <div className="p-3.5 rounded-2xl bg-gradient-to-r from-purple-50 to-orange-50/70 border border-purple-200/80 space-y-2">
              <label className="text-[11px] font-black uppercase tracking-wider text-[#620866] flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" />
                {isOffer ? 'Offer Letter Issue Date (Admin Controlled)' : 'Certificate Date of Issue (Admin Controlled)'}
              </label>
              <input
                type="date"
                value={form.issueDate}
                onChange={(e) => updateField('issueDate', e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-black rounded-xl border border-purple-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/25"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-extrabold text-slate-600 uppercase mb-1">Student / Intern Name</label>
                <input
                  type="text"
                  value={form.fullName}
                  onChange={(e) => updateField('fullName', e.target.value)}
                  className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-purple-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-extrabold text-slate-600 uppercase mb-1">Intern ID / Reference No.</label>
                <input
                  type="text"
                  value={form.internNumber}
                  onChange={(e) => updateField('internNumber', e.target.value)}
                  placeholder="DES/INT/2026/001"
                  className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-slate-200 bg-white text-purple-800 focus:border-purple-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-extrabold text-slate-600 uppercase mb-1">Internship Mode</label>
                <select
                  value={form.mode}
                  onChange={(e) => updateField('mode', e.target.value)}
                  className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-purple-500 outline-none"
                >
                  <option value="Online">Online</option>
                  <option value="Offline">Offline</option>
                  {!isOffer && <option value="Hybrid">Hybrid</option>}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-extrabold text-slate-600 uppercase mb-1">College / Institution</label>
                <input
                  type="text"
                  value={form.college}
                  onChange={(e) => updateField('college', e.target.value)}
                  className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-purple-500 outline-none"
                />
              </div>

              {isOffer && (
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-600 uppercase mb-1">Department</label>
                  <input
                    type="text"
                    value={form.department}
                    onChange={(e) => updateField('department', e.target.value)}
                    className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-purple-500 outline-none"
                  />
                </div>
              )}

              <div className={isOffer ? '' : 'sm:col-span-2'}>
                <label className="block text-[11px] font-extrabold text-slate-600 uppercase mb-1">Internship Domain</label>
                <input
                  type="text"
                  list="doc-editor-domains"
                  value={form.domain}
                  onChange={(e) => updateField('domain', e.target.value)}
                  className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-purple-500 outline-none"
                />
                <datalist id="doc-editor-domains">
                  {ACTIVE_DOMAINS.map((d) => <option key={d} value={d} />)}
                </datalist>
              </div>

              <div>
                <label className="block text-[11px] font-extrabold text-slate-600 uppercase mb-1">Duration</label>
                <input
                  type="text"
                  list="doc-editor-durations"
                  value={form.internshipDuration}
                  onChange={(e) => updateField('internshipDuration', e.target.value)}
                  placeholder="30 Days"
                  className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-purple-500 outline-none"
                />
                <datalist id="doc-editor-durations">
                  <option value="15 Days" />
                  <option value="30 Days" />
                  <option value="45 Days" />
                  <option value="60 Days" />
                  <option value="90 Days" />
                </datalist>
              </div>

              {isOffer && (
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-600 uppercase mb-1">Application Date</label>
                  <input
                    type="date"
                    value={form.dateOfApplication}
                    onChange={(e) => updateField('dateOfApplication', e.target.value)}
                    className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-purple-500 outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-extrabold text-slate-600 uppercase mb-1">Start Date</label>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => updateField('startDate', e.target.value)}
                  className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-purple-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-extrabold text-slate-600 uppercase mb-1">End Date</label>
                <input
                  type="date"
                  value={form.endDate}
                  onChange={(e) => updateField('endDate', e.target.value)}
                  className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-purple-500 outline-none"
                />
              </div>

              {!isOffer && (
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-extrabold text-slate-600 uppercase mb-1">
                    Verified Project Title (Page 2 Annexure)
                  </label>
                  <input
                    type="text"
                    value={form.projectTitle}
                    onChange={(e) => updateField('projectTitle', e.target.value)}
                    placeholder="e.g. Cloud-Native E-Commerce Dashboard"
                    className="w-full px-3 py-2.5 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 focus:border-purple-500 outline-none"
                  />
                </div>
              )}
            </div>

            {/* Refresh Live Preview CTA */}
            <button
              type="button"
              onClick={() => handleRefreshPreview()}
              disabled={previewLoading}
              className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              {previewLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              {previewLoading ? 'Rendering Live PDF Preview...' : 'Update Live PDF Preview'}
            </button>

            {/* Layout Warnings */}
            {warnings.length > 0 && (
              <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 space-y-1">
                <p className="text-xs font-black flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  Dynamic Text Fitting Warning
                </p>
                <ul className="text-[11px] list-disc pl-4 space-y-0.5 font-semibold">
                  {warnings.map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              </div>
            )}

            {/* Status Feedback */}
            {statusMessage && (
              <div className={`p-3.5 rounded-2xl border text-xs font-bold space-y-2 ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}>
                <div className="flex items-start gap-2">
                  {statusMessage.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <span>{statusMessage.text}</span>
                </div>
                {statusMessage.verificationUrl && (
                  <a
                    href={statusMessage.verificationUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#620866] hover:underline"
                  >
                    Open Live /verify Link <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}
          </div>

          {/* RIGHT: Real 2-Page PDF Live Preview */}
          <div className="lg:col-span-7 bg-slate-800 flex flex-col min-h-[340px]">
            <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-700 flex items-center justify-between text-xs text-slate-300 shrink-0">
              <span className="font-bold flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                Live 2-Page PDF Preview ({isOffer ? 'Offer Letter' : 'Completion Certificate + QR'})
              </span>
              {previewUrl && (
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-purple-300 hover:text-white font-bold inline-flex items-center gap-1"
                >
                  Open in New Tab <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>

            <div className="flex-1 relative flex items-center justify-center overflow-hidden">
              {previewLoading && (
                <div className="absolute inset-0 bg-slate-900/75 backdrop-blur-xs z-10 flex flex-col items-center justify-center text-white">
                  <Loader2 className="w-8 h-8 animate-spin text-purple-400 mb-2" />
                  <p className="text-xs font-bold">Generating exact 2-page PDF preview...</p>
                </div>
              )}

              {previewError ? (
                <div className="p-6 max-w-md text-center space-y-3">
                  <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
                  <p className="text-sm font-bold text-white">Preview Error</p>
                  <p className="text-xs text-slate-300">{previewError}</p>
                  <button
                    type="button"
                    onClick={() => handleRefreshPreview()}
                    className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Retry Preview
                  </button>
                </div>
              ) : previewUrl ? (
                <iframe
                  src={`${previewUrl}#toolbar=1&navpanes=0`}
                  title="Live Document PDF Preview"
                  className="w-full h-full border-0 bg-white"
                />
              ) : (
                <p className="text-xs text-slate-400 font-semibold">Click &ldquo;Update Live PDF Preview&rdquo; to render PDF.</p>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Sticky Action Bar */}
        <div className="px-6 py-4 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={handleSaveToDb}
            disabled={savingDb || sendingEmail}
            className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            {savingDb ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Save Edits to DB
          </button>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloading || previewLoading}
              className="px-5 py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-extrabold text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              {downloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              Download PDF
            </button>

            <button
              type="button"
              onClick={() => handleSaveAndSendEmail(warnings.length > 0)}
              disabled={sendingEmail || previewLoading}
              className={`px-5 py-2.5 rounded-xl text-white font-extrabold text-xs flex items-center gap-1.5 shadow-md transition-all cursor-pointer disabled:opacity-50 ${
                isOffer
                  ? 'bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700'
                  : 'bg-gradient-to-r from-[#620866] to-orange-500 hover:from-[#4f0653] hover:to-orange-600'
              }`}
            >
              {sendingEmail ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Sending Email...
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  {isOffer
                    ? 'Save & Send Offer Letter Email'
                    : (warnings.length > 0 ? 'Issue Anyway & Send Cert Email' : 'Save, Approve & Send Certificate Email')}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminDocumentPreviewModal;
