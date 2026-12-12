import { useState, useEffect, useCallback } from 'react';
import { useSearchParams, useParams, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ShieldCheck,
  ShieldAlert,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  Award,
  Building2,
  BookOpen,
  Calendar,
  Monitor,
  FolderGit2,
  User,
  QrCode,
  Loader2,
  ArrowLeft,
  Hash
} from 'lucide-react';
import PageTransition from '../components/PageTransition';

const VerifyCertificate = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { id: pathId } = useParams();

  const tokenParam = searchParams.get('token') || '';
  const idParam = searchParams.get('id') || pathId || '';

  const [manualId, setManualId] = useState(idParam);
  const [loading, setLoading] = useState(Boolean(tokenParam || idParam));
  const [result, setResult] = useState(null); // { verified, certificate, code, message, lookupMode }
  const [inputError, setInputError] = useState('');

  const runVerification = useCallback(async ({ token = '', id = '' }) => {
    setLoading(true);
    setInputError('');
    setResult(null);

    try {
      const qs = token
        ? `token=${encodeURIComponent(token)}`
        : `id=${encodeURIComponent(id.trim())}`;

      const res = await fetch(`/api/verify-certificate?${qs}`, {
        method: 'GET',
        headers: { Accept: 'application/json' }
      });

      const data = await res.json().catch(() => ({
        verified: false,
        code: 'VERIFICATION_ERROR',
        message: 'Unexpected response from verification service.'
      }));

      setResult(data);
    } catch {
      setResult({
        verified: false,
        code: 'NETWORK_ERROR',
        message: 'Unable to reach the verification server. Please check your internet connection and try again.'
      });
    } finally {
      setLoading(false);
    }
  }, []);

  // Automatically verify on load when arriving from a QR code (?token=...) or direct ID link (?id=...)
  useEffect(() => {
    if (!tokenParam && !idParam) return undefined;
    const timer = setTimeout(() => {
      if (tokenParam) {
        runVerification({ token: tokenParam });
      } else if (idParam) {
        setManualId(idParam);
        runVerification({ id: idParam });
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [tokenParam, idParam, runVerification]);

  const handleManualSubmit = (e) => {
    e.preventDefault();
    const cleaned = manualId.trim();
    if (!cleaned) {
      setInputError('Please enter an Intern ID (e.g. DES/INT/2026/0078) or Certificate ID (e.g. DES/CERT/2026/0078 or DES/GROWTH/2026/000001).');
      return;
    }
    setSearchParams({ id: cleaned }, { replace: true });
    runVerification({ id: cleaned });
  };

  const getFailureMeta = (code) => {
    switch (code) {
      case 'INVALID_TOKEN':
        return {
          title: 'Invalid or Tampered QR Code',
          badge: 'Token Validation Failed',
          icon: ShieldAlert,
          tone: 'rose'
        };
      case 'CERTIFICATE_NOT_ISSUED':
        return {
          title: 'Certificate Not Yet Issued',
          badge: 'Issuance Pending',
          icon: Clock,
          tone: 'amber'
        };
      case 'REGISTRATION_NOT_APPROVED':
        return {
          title: 'Internship Not Approved',
          badge: 'Unverified Status',
          icon: ShieldAlert,
          tone: 'amber'
        };
      case 'NOT_FOUND':
        return {
          title: 'Certificate Record Not Found',
          badge: 'Unverifiable ID',
          icon: XCircle,
          tone: 'rose'
        };
      default:
        return {
          title: 'Unable to Verify Certificate',
          badge: 'Verification Failed',
          icon: ShieldAlert,
          tone: 'rose'
        };
    }
  };

  return (
    <PageTransition>
      <div className="min-h-screen pt-24 pb-20 px-4 sm:px-6 lg:px-8 bg-gradient-to-b from-purple-50/70 via-white to-orange-50/40 relative overflow-hidden">
        {/* Subtle DAKH Brand Ambient Accents */}
        <div className="pointer-events-none absolute -top-24 -right-24 w-96 h-96 rounded-full bg-purple-600/10 blur-3xl" />
        <div className="pointer-events-none absolute top-1/2 -left-24 w-80 h-80 rounded-full bg-orange-500/10 blur-3xl" />

        <div className="max-w-3xl mx-auto relative z-10">
          {/* Top Brand Header */}
          <div className="text-center mb-8">
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-gradient-to-r from-purple-700/10 to-orange-500/10 border border-purple-200 text-purple-800 text-xs font-extrabold uppercase tracking-wider mb-4">
              <ShieldCheck className="w-4 h-4 text-purple-700" />
              Official DAKH Credential Verification
            </div>

            <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900">
              Certificate{' '}
              <span className="bg-gradient-to-r from-[#620866] via-purple-700 to-orange-500 bg-clip-text text-transparent">
                Verification Portal
              </span>
            </h1>

            <p className="mt-3 text-sm sm:text-base text-slate-600 max-w-xl mx-auto font-medium">
              Scan the QR code on any official DAKH EDU SOLUTIONS Internship or Achievement Certificate for instant verification, or enter the Intern ID / Certificate ID below.
            </p>
          </div>

          {/* Manual Verification Search Box */}
          <div className="bg-white/95 backdrop-blur-md rounded-3xl p-5 sm:p-7 shadow-xl shadow-purple-900/5 border border-purple-100/80 mb-8">
            <form onSubmit={handleManualSubmit} className="space-y-3">
              <label htmlFor="verify-id-input" className="block text-xs font-extrabold uppercase tracking-wider text-slate-700">
                Verify by Intern ID or Certificate ID
              </label>
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-purple-500 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="verify-id-input"
                    type="text"
                    value={manualId}
                    onChange={(e) => {
                      setManualId(e.target.value);
                      if (inputError) setInputError('');
                    }}
                    placeholder="e.g. DES/INT/2026/0078, DES/CERT/2026/0078, or DES/GROWTH/2026/000001"
                    className="w-full pl-11 pr-4 py-3.5 rounded-2xl border border-slate-200 focus:border-purple-600 focus:ring-4 focus:ring-purple-500/15 outline-none text-sm font-mono font-bold text-slate-900 placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 bg-slate-50/70 focus:bg-white transition-all"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-7 py-3.5 rounded-2xl bg-gradient-to-r from-[#620866] to-orange-500 hover:from-[#4f0653] hover:to-orange-600 text-white font-extrabold text-sm shadow-lg shadow-purple-700/20 hover:shadow-purple-700/30 transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shrink-0"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Verifying...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      Verify Now
                    </>
                  )}
                </button>
              </div>
              {inputError && (
                <p className="text-xs font-bold text-rose-600 flex items-center gap-1.5 pt-1">
                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                  {inputError}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] text-slate-500 font-medium">
                <span className="inline-flex items-center gap-1">
                  <QrCode className="w-3.5 h-3.5 text-orange-500" />
                  QR scans verify automatically with signed tokens
                </span>
                <span>•</span>
                <span>Supports both Intern ID &amp; Certificate ID</span>
              </div>
            </form>
          </div>

          {/* Dynamic Verification Result Area */}
          <AnimatePresence mode="wait">
            {loading && (
              <motion.div
                key="loading"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="bg-white rounded-3xl p-10 text-center shadow-xl shadow-purple-900/5 border border-purple-100"
              >
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-[#620866] to-orange-500 text-white flex items-center justify-center mx-auto mb-4 shadow-lg shadow-purple-700/20">
                  <Loader2 className="w-8 h-8 animate-spin" />
                </div>
                <h2 className="text-lg font-black text-slate-900">Validating Official Credential...</h2>
                <p className="text-sm text-slate-500 mt-1 font-medium">
                  Checking cryptographic signature and DAKH EDU SOLUTIONS records.
                </p>
              </motion.div>
            )}

            {!loading && result?.verified && result.certificate && (
              <motion.div
                key="verified"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="bg-white rounded-3xl overflow-hidden shadow-2xl shadow-purple-900/10 border border-purple-200/80"
              >
                {/* Verified Top Banner */}
                <div className={`${
                  result.certificate.certificateType === 'growth_achievement'
                    ? 'bg-gradient-to-r from-[#301B3D] via-[#57296D] to-[#D19B43]'
                    : 'bg-gradient-to-r from-[#620866] via-[#7b157f] to-orange-500'
                } px-6 sm:px-8 py-6 text-white`}>
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                      <div className="w-12 h-12 rounded-2xl bg-white/15 backdrop-blur-md border border-white/25 flex items-center justify-center shrink-0">
                        <CheckCircle2 className="w-7 h-7 text-emerald-300" />
                      </div>
                      <div>
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider bg-emerald-400/20 text-emerald-100 border border-emerald-300/30 px-2.5 py-0.5 rounded-full">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          {result.certificate.certificateType === 'growth_achievement'
                            ? 'Verified Achievement Credential'
                            : 'Verified Authentic Certificate'}
                        </span>
                        <h2 className="text-xl sm:text-2xl font-black mt-1 tracking-tight">
                          {result.certificate.recipientName || result.certificate.studentName}
                        </h2>
                      </div>
                    </div>

                    <div className="bg-white/15 backdrop-blur-md rounded-2xl px-4 py-2.5 border border-white/20 text-right">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-orange-100">
                        Certificate ID
                      </div>
                      <div className="text-sm sm:text-base font-mono font-black text-white">
                        {result.certificate.certificateId}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Verified Details Body */}
                <div className="p-6 sm:p-8 space-y-6">
                  {/* Superseded Previous Participation Notice (if older QR was scanned after upgrade) */}
                  {result.superseded && result.supersededNotice && (
                    <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs sm:text-sm font-semibold flex items-start gap-3">
                      <Award className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-black text-amber-900 uppercase tracking-wider text-[11px] mb-0.5">
                          Previous Training Participation Certificate Superseded
                        </div>
                        <p className="leading-relaxed">{result.supersededNotice}</p>
                      </div>
                    </div>
                  )}

                  {/* Official Certification Type Banner */}
                  <div className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
                    result.certificate.certificateType === 'growth_achievement'
                      ? 'bg-gradient-to-r from-[#57296D]/10 via-[#EEEDEA]/60 to-[#D19B43]/15 border-[#D19B43]/40'
                      : result.certificate.certificateType === 'participation'
                        ? 'bg-gradient-to-r from-orange-50 to-purple-50/70 border-orange-200'
                        : 'bg-gradient-to-r from-purple-50 to-emerald-50/60 border-purple-200'
                  }`}>
                    <div className="flex items-center gap-3">
                      <div className={`p-2.5 rounded-xl bg-white shadow-xs ${
                        result.certificate.certificateType === 'growth_achievement'
                          ? 'text-[#D19B43]'
                          : result.certificate.certificateType === 'participation'
                            ? 'text-orange-600'
                            : 'text-[#620866]'
                      }`}>
                        <Award className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          {result.certificate.certificateType === 'growth_achievement'
                            ? 'Credential Category (Non-Internship Recognition)'
                            : 'Certification Type'}
                        </div>
                        <div className="text-sm sm:text-base font-black text-slate-900">
                          {result.certificate.certificationType || 'Internship Completion – Project Verified'}
                        </div>
                      </div>
                    </div>
                    <span className={`px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider border ${
                      result.certificate.certificateType === 'growth_achievement'
                        ? 'bg-[#57296D] text-white border-[#57296D]'
                        : result.certificate.certificateType === 'participation'
                          ? 'bg-orange-100 text-orange-800 border-orange-200'
                          : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                    }`}>
                      {result.certificate.certificateType === 'growth_achievement'
                        ? 'Growth Achievement'
                        : result.certificate.certificateType === 'participation'
                          ? 'Training Verified'
                          : 'Project Verified'}
                    </span>
                  </div>

                  {result.certificate.certificateType === 'growth_achievement' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                      <DetailRow
                        icon={User}
                        label="Recipient Name"
                        value={result.certificate.recipientName || result.certificate.studentName}
                      />
                      <DetailRow
                        icon={Hash}
                        label="Certificate ID"
                        value={result.certificate.certificateId}
                        mono
                      />
                      <DetailRow
                        icon={Award}
                        label="Award Title"
                        value={result.certificate.achievementTitle || 'Certificate of Achievement'}
                      />
                      <DetailRow
                        icon={Calendar}
                        label="Date of Issue"
                        value={result.certificate.issueDate}
                      />
                      <DetailRow
                        icon={Building2}
                        label="Issued By"
                        value={result.certificate.organization || 'DAKH Edu Solutions'}
                      />
                      <DetailRow
                        icon={ShieldCheck}
                        label="Verification Status"
                        value={result.certificate.status || 'Verified & Active'}
                      />
                    </div>
                  ) : (
                    <>
                      {/* Highlights Row */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="p-4 rounded-2xl bg-purple-50/70 border border-purple-100 flex items-start gap-3">
                          <div className="p-2 rounded-xl bg-white text-[#620866] shadow-xs">
                            <BookOpen className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="text-[11px] font-bold uppercase tracking-wider text-purple-700/80">
                              Internship Domain
                            </div>
                            <div className="text-sm font-black text-slate-900 mt-0.5">
                              {result.certificate.domain}
                            </div>
                          </div>
                        </div>

                        {result.certificate.certificateType === 'participation' ? (
                          <div className="p-4 rounded-2xl bg-orange-50/70 border border-orange-100 flex items-start gap-3">
                            <div className="p-2 rounded-xl bg-white text-orange-600 shadow-xs">
                              <ShieldCheck className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="text-[11px] font-bold uppercase tracking-wider text-orange-700/80">
                                Verification Annexure
                              </div>
                              <div className="text-sm font-black text-slate-900 mt-0.5">
                                Training Participation Only
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="p-4 rounded-2xl bg-orange-50/70 border border-orange-100 flex items-start gap-3">
                            <div className="p-2 rounded-xl bg-white text-orange-600 shadow-xs">
                              <FolderGit2 className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="text-[11px] font-bold uppercase tracking-wider text-orange-700/80">
                                Verified Project Title
                              </div>
                              <div className="text-sm font-black text-slate-900 mt-0.5">
                                {result.certificate.projectTitle}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Structured Credential Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                        <DetailRow icon={User} label="Intern Name" value={result.certificate.studentName} />
                        <DetailRow icon={Hash} label="Intern ID" value={result.certificate.internId} mono />
                        <DetailRow icon={Building2} label="College / Institution" value={result.certificate.college} />
                        <DetailRow icon={Monitor} label="Mode of Internship" value={result.certificate.mode} />
                        <DetailRow
                          icon={Calendar}
                          label="Internship Period"
                          value={
                            result.certificate.startDate && result.certificate.endDate
                              ? `${result.certificate.startDate} to ${result.certificate.endDate}`
                              : result.certificate.duration
                          }
                        />
                        <DetailRow icon={Award} label="Duration" value={result.certificate.duration} />
                        {result.certificate.issueDate && (
                          <DetailRow icon={Calendar} label="Date of Issue" value={result.certificate.issueDate} />
                        )}
                        <DetailRow icon={ShieldCheck} label="Issuing Authority" value={result.certificate.organization} />
                      </div>
                    </>
                  )}

                  {/* Authenticity Footer Note */}
                  <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
                    <div className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        Confirmed via live DAKH EDU SOLUTIONS records ({result.lookupMode === 'qr_token' ? 'Signed QR Token' : 'Manual ID Lookup'}).
                      </span>
                    </div>
                    <span className="font-extrabold text-[#620866] uppercase tracking-wider text-[11px] shrink-0">
                      Status: {result.certificate.status}
                    </span>
                  </div>
                </div>
              </motion.div>
            )}

            {!loading && result && !result.verified && (
              <motion.div
                key="invalid"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="bg-white rounded-3xl overflow-hidden shadow-xl border border-slate-200"
              >
                {(() => {
                  const meta = getFailureMeta(result.code);
                  const IconComponent = meta.icon;
                  const isAmber = meta.tone === 'amber';
                  return (
                    <>
                      <div className={`px-6 sm:px-8 py-5 border-b flex items-center gap-3.5 ${
                        isAmber
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : 'bg-rose-50 border-rose-200 text-rose-900'
                      }`}>
                        <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                          isAmber ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-600'
                        }`}>
                          <IconComponent className="w-6 h-6" />
                        </div>
                        <div>
                          <span className={`inline-block text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
                            isAmber ? 'bg-amber-200/70 text-amber-900' : 'bg-rose-200/70 text-rose-800'
                          }`}>
                            {meta.badge}
                          </span>
                          <h2 className="text-lg sm:text-xl font-black mt-0.5">{meta.title}</h2>
                        </div>
                      </div>
                      <div className="p-6 sm:p-8 space-y-4">
                        <p className="text-sm sm:text-base text-slate-700 font-medium leading-relaxed">
                          {result.message || 'This certificate could not be verified in DAKH EDU SOLUTIONS records.'}
                        </p>
                        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs text-slate-600 space-y-1.5">
                          <p className="font-bold text-slate-800">Troubleshooting tips:</p>
                          <p>• Double-check the Intern ID (e.g. <span className="font-mono font-bold">DES/INT/2026/0078</span>) or Certificate ID (e.g. <span className="font-mono font-bold">DES/CERT/2026/0078</span>).</p>
                          <p>• Certificates become verifiable only after project approval and official issuance by DAKH EDU SOLUTIONS.</p>
                          <p>
                            • Need help? Contact{' '}
                            <a href="mailto:dakhedusolution@gmail.com" className="text-[#620866] font-bold hover:underline">
                              dakhedusolution@gmail.com
                            </a>
                            .
                          </p>
                        </div>
                      </div>
                    </>
                  );
                })()}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Back to Home Link */}
          <div className="mt-10 text-center">
            <Link
              to="/"
              className="inline-flex items-center gap-2 text-xs font-extrabold text-slate-500 hover:text-[#620866] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to DAKH EDU SOLUTIONS Home
            </Link>
          </div>
        </div>
      </div>
    </PageTransition>
  );
};

const DetailRow = ({ icon: Icon, label, value, mono = false }) => (
  <div className="flex items-start gap-3 p-3 rounded-2xl hover:bg-slate-50/80 transition-colors">
    <div className="p-2 rounded-xl bg-purple-50 text-[#620866] shrink-0 mt-0.5">
      <Icon className="w-4 h-4" />
    </div>
    <div className="min-w-0">
      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{label}</div>
      <div className={`text-sm font-bold text-slate-900 mt-0.5 break-words ${mono ? 'font-mono text-[#620866]' : ''}`}>
        {value || '—'}
      </div>
    </div>
  </div>
);

export default VerifyCertificate;
