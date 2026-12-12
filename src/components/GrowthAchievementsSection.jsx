import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  Award,
  CheckCircle2,
  Lock,
  Unlock,
  Download,
  Eye,
  ShieldCheck,
  Sparkles,
  Loader2,
  AlertCircle,
  RefreshCw,
  ExternalLink,
  X
} from 'lucide-react';
import { supabase } from '../lib/supabase';

const MILESTONE_ROADMAP = [
  { count: 10, title: 'Certificate of Achievement', subtitle: 'Official signed digital credential' },
  { count: 50, title: 'T-shirt & Goodies', subtitle: 'Official DAKH brand merchandise kit' },
  { count: 80, title: 'Silver Achiever', subtitle: 'Silver tier recognition badge' },
  { count: 100, title: 'Century Achiever', subtitle: '100 verified referrals milestone' },
  { count: 150, title: 'Gold Achiever', subtitle: 'Gold tier leadership recognition' },
  { count: 250, title: 'Diamond Achiever', subtitle: 'Diamond performer honour' },
  { count: 500, title: 'Growth Manager Eligibility', subtitle: 'Priority leadership review' },
  { count: 1000, title: 'Elite Performer', subtitle: 'Top-tier national recognition' },
  { count: 2000, title: 'Career Opportunity', subtitle: '₹2–4 LPA selection eligibility' }
];

const CONFETTI_PIECES = [
  { id: 0, left: '6%', color: '#D19B43', delay: 0.05, duration: 2.2, rotate: 140 },
  { id: 1, left: '14%', color: '#57296D', delay: 0.15, duration: 2.5, rotate: -120 },
  { id: 2, left: '22%', color: '#E8B85F', delay: 0.08, duration: 2.1, rotate: 190 },
  { id: 3, left: '31%', color: '#301B3D', delay: 0.22, duration: 2.4, rotate: -160 },
  { id: 4, left: '40%', color: '#D19B43', delay: 0.1, duration: 2.3, rotate: 150 },
  { id: 5, left: '49%', color: '#7E3F9E', delay: 0.18, duration: 2.0, rotate: -140 },
  { id: 6, left: '58%', color: '#D19B43', delay: 0.04, duration: 2.6, rotate: 175 },
  { id: 7, left: '67%', color: '#57296D', delay: 0.25, duration: 2.2, rotate: -195 },
  { id: 8, left: '76%', color: '#E8B85F', delay: 0.12, duration: 2.4, rotate: 130 },
  { id: 9, left: '84%', color: '#301B3D', delay: 0.2, duration: 2.1, rotate: -115 },
  { id: 10, left: '92%', color: '#D19B43', delay: 0.07, duration: 2.5, rotate: 165 },
  { id: 11, left: '52%', color: '#F3D186', delay: 0.28, duration: 2.3, rotate: -155 }
];

function getCelebrationStorageKey(memberKey) {
  return `dakh_achievement_celebration_seen_${memberKey || 'member'}`;
}

const GrowthAchievementsSection = ({
  profile,
  achievement,
  verifiedReferralsFallback = 0,
  loading = false,
  error = '',
  onRetry
}) => {
  const prefersReducedMotion = useReducedMotion();

  const memberKey = profile?.dbId || profile?.id || profile?.partnerCode || 'member';
  const fullName = profile?.fullName || 'DAKH Growth Member';

  // Server-evaluated progress (with safe fallback from dashboard metrics)
  const verifiedReferrals = Math.max(
    0,
    Number(achievement?.verifiedReferrals ?? verifiedReferralsFallback ?? 0)
  );
  const threshold = Number(achievement?.threshold || 10);
  const clampedCount = Math.min(verifiedReferrals, threshold);
  const revealPercent = Math.min(100, Math.floor((clampedCount / threshold) * 100));
  const remainingReferrals = Math.max(0, threshold - verifiedReferrals);

  const certificate = achievement?.certificate || null;
  const isUnlocked = Boolean(achievement?.eligible && certificate && certificate.status === 'Issued');
  const migrationRequired = Boolean(achievement?.migrationRequired);

  // Celebration plays ONLY once per member upon unlocking 10/10
  const [showCelebration, setShowCelebration] = useState(false);
  const [pdfActionLoading, setPdfActionLoading] = useState(''); // '' | 'view' | 'download'
  const [pdfError, setPdfError] = useState('');
  const [previewBlobUrl, setPreviewBlobUrl] = useState('');

  // Trigger one-time unlock celebration
  useEffect(() => {
    if (!isUnlocked || !certificate?.certificateId) return;
    if (certificate.celebrationSeen) return;

    const storageKey = getCelebrationStorageKey(memberKey);
    try {
      if (window.localStorage.getItem(storageKey) === certificate.certificateId) {
        return;
      }
      window.localStorage.setItem(storageKey, certificate.certificateId);
    } catch {
      // Ignore storage restrictions
    }

    const startTimer = setTimeout(() => {
      setShowCelebration(true);
    }, 80);

    // Persist celebration_seen_at server-side so it doesn't replay on another device
    (async () => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        if (!token) return;
        await fetch('/api/submit-payment-utr', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ action: 'growth_hub_achievement_celebration_seen' })
        });
      } catch {
        // Non-blocking
      }
    })();

    const endTimer = setTimeout(() => {
      setShowCelebration(false);
    }, 3600);

    return () => {
      clearTimeout(startTimer);
      clearTimeout(endTimer);
    };
  }, [isUnlocked, certificate?.certificateId, certificate?.celebrationSeen, memberKey]);

  // Clean up preview blob URL on unmount
  useEffect(() => {
    return () => {
      if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
      }
    };
  }, [previewBlobUrl]);

  const handleCertificatePdf = useCallback(
    async (mode) => {
      if (!isUnlocked) return;
      setPdfError('');
      setPdfActionLoading(mode);

      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        if (!token) {
          throw new Error('Your session has expired. Please sign in again.');
        }

        const res = await fetch('/api/submit-payment-utr', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            action: 'growth_hub_achievement_download',
            disposition: mode === 'view' ? 'inline' : 'attachment'
          })
        });

        if (!res.ok) {
          const errPayload = await res.json().catch(() => ({}));
          throw new Error(errPayload.error || 'Unable to generate your Certificate of Achievement.');
        }

        const pdfBlob = await res.blob();
        const blobUrl = URL.createObjectURL(pdfBlob);

        if (mode === 'view') {
          if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
          setPreviewBlobUrl(blobUrl);
        } else {
          const safeId = (certificate?.certificateId || 'DAKH_GROWTH').replace(/[^A-Za-z0-9_-]/g, '_');
          const link = document.createElement('a');
          link.href = blobUrl;
          link.download = `DAKH_Achievement_${safeId}.pdf`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
        }
      } catch (err) {
        setPdfError(err.message || 'Unable to load certificate PDF. Please retry.');
      } finally {
        setPdfActionLoading('');
      }
    },
    [isUnlocked, certificate, previewBlobUrl]
  );

  // Determine the single "next active" milestone index in the vertical roadmap
  const nextActiveIndex = MILESTONE_ROADMAP.findIndex((m) => verifiedReferrals < m.count);

  if (loading) {
    return (
      <section className="bg-white rounded-2xl border border-slate-200/90 p-6 animate-pulse space-y-4">
        <div className="h-5 w-48 bg-slate-200 rounded-md" />
        <div className="h-3 w-72 bg-slate-100 rounded-md" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2">
          <div className="lg:col-span-7 h-64 bg-[#EEEDEA] rounded-2xl" />
          <div className="lg:col-span-5 h-64 bg-slate-100 rounded-2xl" />
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="bg-white rounded-2xl border border-rose-200 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-extrabold text-slate-950">Unable to load Your Achievements</h2>
            <p className="text-xs text-slate-600 mt-0.5">{error}</p>
          </div>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#57296D] hover:bg-[#301B3D] text-white text-xs font-bold cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        )}
      </section>
    );
  }

  return (
    <section
      aria-labelledby="your-achievements-heading"
      className="relative bg-white rounded-2xl border border-[#57296D]/15 shadow-xs overflow-hidden"
    >
      {/* Subtle One-Time Confetti Overlay (plays only once on unlock, respects reduced motion) */}
      <AnimatePresence>
        {showCelebration && !prefersReducedMotion && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
          >
            {CONFETTI_PIECES.map((piece) => (
              <motion.span
                key={piece.id}
                initial={{ y: -20, opacity: 0, rotate: 0, scale: 0.8 }}
                animate={{
                  y: [0, 320, 440],
                  opacity: [0, 1, 1, 0],
                  rotate: piece.rotate,
                  scale: [0.8, 1, 0.9]
                }}
                exit={{ opacity: 0 }}
                transition={{
                  duration: piece.duration,
                  delay: piece.delay,
                  ease: 'easeOut'
                }}
                style={{
                  left: piece.left,
                  backgroundColor: piece.color
                }}
                className="absolute top-0 w-2.5 h-2.5 rounded-xs shadow-xs"
              />
            ))}
          </div>
        )}
      </AnimatePresence>

      {/* Top Header Strip */}
      <div className="px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-[#301B3D] via-[#57296D] to-[#301B3D] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#D19B43]/20 border border-[#D19B43]/50 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5 text-[#D19B43]" />
          </div>
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-[#F3D186]">
              <Sparkles className="w-3 h-3" />
              Growth Network Recognition
            </div>
            <h2 id="your-achievements-heading" className="text-base sm:text-lg font-extrabold tracking-tight">
              Your Achievements
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold border ${
              isUnlocked
                ? 'bg-[#D19B43] text-[#301B3D] border-[#F3D186]'
                : 'bg-white/10 text-white border-white/20'
            }`}
          >
            {isUnlocked ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" />
                Certificate Unlocked ({verifiedReferrals} Verified)
              </>
            ) : (
              <>
                <Lock className="w-3.5 h-3.5 text-[#F3D186]" />
                {clampedCount}/{threshold} Verified Referrals
              </>
            )}
          </span>
        </div>
      </div>

      {/* Main Content Grid: Left = Progressive Certificate Card, Right = Vertical Milestone Roadmap */}
      <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 bg-[#EEEDEA]/45">
        {/* ================= LEFT COLUMN: CERTIFICATE OF ACHIEVEMENT & REVEAL ================= */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white rounded-2xl border border-[#57296D]/15 p-5 space-y-4 shadow-xs">
            {/* Title + Stats Row */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-[#57296D]/10 text-[#57296D] border border-[#57296D]/20">
                  Milestone #1 • 10 Verified Referrals
                </span>
                <h3 className="text-base sm:text-lg font-extrabold text-[#301B3D] mt-1.5">
                  Certificate of Achievement
                </h3>
              </div>
              <div className="text-right">
                <div className="text-2xl font-black text-[#57296D] leading-none">
                  {revealPercent}%
                </div>
                <div className="text-[11px] font-bold text-slate-500 mt-1">
                  {isUnlocked
                    ? '100% Unlocked'
                    : `${remainingReferrals} referral${remainingReferrals === 1 ? '' : 's'} remaining`}
                </div>
              </div>
            </div>

            {/* Animated Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                <span>
                  Verified referrals:{' '}
                  <strong className="text-[#57296D]">
                    {clampedCount}/{threshold}
                  </strong>
                  {verifiedReferrals > threshold && (
                    <span className="text-slate-500 font-semibold"> ({verifiedReferrals} total)</span>
                  )}
                </span>
                <span className="text-[#9a6b1f] font-extrabold">
                  {isUnlocked ? 'Eligible & Issued' : `${revealPercent}% Revealed`}
                </span>
              </div>
              <div
                className="h-3 w-full rounded-full bg-[#EEEDEA] overflow-hidden border border-slate-200/80"
                role="progressbar"
                aria-valuenow={revealPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Certificate of Achievement progress"
              >
                <motion.div
                  initial={prefersReducedMotion ? { width: `${revealPercent}%` } : { width: 0 }}
                  animate={{ width: `${revealPercent}%` }}
                  transition={{ duration: prefersReducedMotion ? 0 : 0.85, ease: 'easeOut' }}
                  className="h-full rounded-full bg-gradient-to-r from-[#57296D] via-[#7c3b9c] to-[#D19B43]"
                />
              </div>
              {/* 10% Tick Indicators */}
              <div className="grid grid-cols-10 gap-1 pt-0.5" aria-hidden="true">
                {Array.from({ length: 10 }, (_, idx) => {
                  const filled = idx < clampedCount;
                  return (
                    <span
                      key={idx}
                      className={`h-1 rounded-full transition-colors ${
                        filled ? 'bg-[#D19B43]' : 'bg-slate-200'
                      }`}
                    />
                  );
                })}
              </div>
            </div>

            {/* Unlock Congratulations Banner (Only when 10+ verified referrals) */}
            {isUnlocked && (
              <motion.div
                initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-4 rounded-xl bg-gradient-to-r from-[#301B3D] via-[#57296D] to-[#46205a] text-white border border-[#D19B43]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-0.5">
                  <div className="text-sm sm:text-base font-extrabold text-[#F3D186]">
                    Congratulations, {certificate.recipientName || fullName}!
                  </div>
                  <p className="text-xs text-purple-100">
                    You have unlocked your Certificate of Achievement.
                  </p>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <div className="text-[10px] uppercase tracking-wider text-purple-200 font-bold">
                    Certificate ID
                  </div>
                  <div className="font-mono text-xs font-extrabold text-white">
                    {certificate.certificateId}
                  </div>
                </div>
              </motion.div>
            )}

            {/* Migration Warning (only if SQL hasn't been executed yet and user reached >=10) */}
            {migrationRequired && verifiedReferrals >= threshold && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  You have reached {verifiedReferrals} verified referrals! Certificate issuance is awaiting one-time database table activation by the DAKH Admin.
                </span>
              </div>
            )}

            {/* Progressive Unsigned Certificate Preview (A4 Landscape Aspect Ratio: 841.89 / 595.28) */}
            <div className="relative rounded-2xl overflow-hidden border-2 border-[#D19B43]/45 bg-[#EEEDEA] shadow-sm">
              <div
                className="relative w-full select-none"
                style={{ aspectRatio: '841.89 / 595.28' }}
              >
                {/* Base Unsigned Certificate Artwork (NEVER exposes real signed PDF or CEO signature) */}
                <div className="absolute inset-0 bg-[#FAF9F6] p-3 sm:p-5 flex flex-col justify-between">
                  {/* Outer & Inner Ornamental Frame */}
                  <div className="w-full h-full border-2 border-[#57296D]/80 p-1.5 sm:p-2 relative flex flex-col justify-between">
                    <div className="w-full h-full border border-[#D19B43] px-4 sm:px-7 py-3 sm:py-5 flex flex-col justify-between relative bg-gradient-to-b from-white via-[#FAF9F6] to-[#F4F1EC]">
                      {/* Corner Gold Accents */}
                      <span className="absolute top-1.5 left-1.5 w-3.5 h-3.5 border-t-2 border-l-2 border-[#D19B43]" />
                      <span className="absolute top-1.5 right-1.5 w-3.5 h-3.5 border-t-2 border-r-2 border-[#D19B43]" />
                      <span className="absolute bottom-1.5 left-1.5 w-3.5 h-3.5 border-b-2 border-l-2 border-[#D19B43]" />
                      <span className="absolute bottom-1.5 right-1.5 w-3.5 h-3.5 border-b-2 border-r-2 border-[#D19B43]" />

                      {/* Header Brand */}
                      <div className="text-center space-y-1">
                        <div className="text-[9px] sm:text-[11px] font-black tracking-[0.22em] text-[#57296D] uppercase">
                          DAKH EDU SOLUTIONS
                        </div>
                        <div className="text-sm sm:text-xl font-black tracking-wide text-[#301B3D] uppercase">
                          Certificate of Achievement
                        </div>
                        <div className="mx-auto w-20 sm:w-28 h-0.5 bg-gradient-to-r from-transparent via-[#D19B43] to-transparent" />
                      </div>

                      {/* Candidate Name Centerpiece */}
                      <div className="text-center space-y-1 sm:space-y-1.5 my-auto py-1">
                        <div className="text-[8px] sm:text-[10px] uppercase tracking-[0.18em] text-[#746D77] font-semibold">
                          Proudly Presented To
                        </div>
                        <div
                          className="text-base sm:text-2xl italic font-semibold text-[#57296D] px-2 truncate"
                          style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
                        >
                          {certificate?.recipientName || fullName}
                        </div>
                        <div className="mx-auto w-3/5 h-[1.5px] bg-[#D19B43]" />
                        <p className="text-[8px] sm:text-[10px] text-[#746D77] max-w-[85%] mx-auto leading-snug">
                          In recognition of outstanding contribution and achieving 10+ verified referrals in the DAKH Global Growth Network.
                        </p>
                      </div>

                      {/* Footer Metadata & Unsigned Seal Placeholder */}
                      <div className="flex items-end justify-between text-[7px] sm:text-[9px] text-[#746D77] pt-1">
                        <div className="space-y-0.5 text-left">
                          <div>
                            <span className="font-semibold">Certificate ID:</span>{' '}
                            <span className="font-mono font-bold text-[#301B3D]">
                              {isUnlocked ? certificate.certificateId : 'DES/GROWTH/2026/••••••'}
                            </span>
                          </div>
                          <div>
                            <span className="font-semibold">Issue Date:</span>{' '}
                            <span className="font-bold text-[#301B3D]">
                              {isUnlocked ? certificate.issueDate : 'Issued at 10/10'}
                            </span>
                          </div>
                        </div>

                        <div className="text-right">
                          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EEEDEA] border border-[#D19B43]/50 text-[7px] sm:text-[8px] font-bold text-[#57296D]">
                            {isUnlocked ? (
                              <>
                                <ShieldCheck className="w-2.5 h-2.5 text-emerald-700" />
                                Signed PDF Ready
                              </>
                            ) : (
                              <>
                                <Lock className="w-2.5 h-2.5 text-[#D19B43]" />
                                Unsigned Preview
                              </>
                            )}
                          </div>
                          <div className="text-[7px] sm:text-[8px] font-bold text-[#301B3D] mt-0.5">
                            Founder &amp; CEO — DAKH Edu Solutions
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Frosted-Glass Left-to-Right Reveal Curtain (covers remaining 100 - revealPercent %) */}
                {revealPercent < 100 && (
                  <motion.div
                    initial={
                      prefersReducedMotion
                        ? { left: `${revealPercent}%`, width: `${100 - revealPercent}%` }
                        : { left: '0%', width: '100%' }
                    }
                    animate={{ left: `${revealPercent}%`, width: `${100 - revealPercent}%` }}
                    transition={{ duration: prefersReducedMotion ? 0 : 0.9, ease: 'easeOut' }}
                    className="absolute top-0 bottom-0 right-0 z-10 backdrop-blur-[6px] bg-[#301B3D]/25 border-l-2 border-[#D19B43] flex items-center justify-center p-3"
                  >
                    <div className="px-3 py-2 rounded-xl bg-[#301B3D]/85 text-white border border-[#D19B43]/60 text-center shadow-lg max-w-[200px]">
                      <Lock className="w-4 h-4 text-[#D19B43] mx-auto mb-1" />
                      <div className="text-[11px] font-extrabold leading-tight">
                        {100 - revealPercent}% Locked
                      </div>
                      <div className="text-[10px] text-purple-200 mt-0.5">
                        {remainingReferrals} more verified referral{remainingReferrals === 1 ? '' : 's'} to unlock
                      </div>
                    </div>
                  </motion.div>
                )}

                {/* One-time Gold Shimmer Sweep when unlocked */}
                {showCelebration && !prefersReducedMotion && (
                  <motion.div
                    aria-hidden="true"
                    initial={{ x: '-120%' }}
                    animate={{ x: '220%' }}
                    transition={{ duration: 1.4, ease: 'easeInOut' }}
                    className="pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-[#D19B43]/35 to-transparent skew-x-[-20deg] z-10"
                  />
                )}
              </div>
            </div>

            {/* Action Buttons & Error State */}
            {pdfError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  {pdfError}
                </span>
                <button
                  type="button"
                  onClick={() => handleCertificatePdf('download')}
                  className="px-2.5 py-1 rounded-lg bg-rose-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              {isUnlocked ? (
                <>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={Boolean(pdfActionLoading)}
                      onClick={() => handleCertificatePdf('view')}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#57296D] hover:bg-[#301B3D] text-white text-xs font-extrabold cursor-pointer transition-colors disabled:opacity-60"
                    >
                      {pdfActionLoading === 'view' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                      View Certificate
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(pdfActionLoading)}
                      onClick={() => handleCertificatePdf('download')}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#D19B43] hover:bg-[#b98431] text-[#301B3D] text-xs font-extrabold cursor-pointer transition-colors disabled:opacity-60"
                    >
                      {pdfActionLoading === 'download' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      Download PDF
                    </button>
                  </div>

                  <Link
                    to={`/verify-certificate?id=${encodeURIComponent(certificate.certificateId)}`}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#57296D] hover:underline"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Verify Credential
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                </>
              ) : (
                <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 bg-[#EEEDEA]/70 border border-slate-200/80 rounded-xl px-3.5 py-2.5">
                  <span>
                    Only genuine, payment-verified referrals count toward unlocking your signed certificate.
                  </span>
                  <span className="font-extrabold text-[#57296D] shrink-0">
                    {revealPercent}% / 100%
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ================= RIGHT COLUMN: VERTICAL MILESTONE ROADMAP ILLUSTRATION ================= */}
        <div className="lg:col-span-5">
          <div className="bg-white rounded-2xl border border-[#57296D]/15 p-5 h-full shadow-xs flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-[#301B3D]">
                  Achievement Roadmap
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Your progression across DAKH Growth milestones
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-[#EEEDEA] text-[#301B3D] text-[11px] font-extrabold font-mono shrink-0">
                {verifiedReferrals} Verified
              </span>
            </div>

            <ol className="relative flex-1 space-y-0" aria-label="Growth milestone roadmap">
              {MILESTONE_ROADMAP.map((milestone, idx) => {
                const completed = verifiedReferrals >= milestone.count;
                const isNextActive = idx === nextActiveIndex;
                const isLast = idx === MILESTONE_ROADMAP.length - 1;
                const activePercent = isNextActive
                  ? Math.min(100, Math.round((verifiedReferrals / milestone.count) * 100))
                  : completed
                    ? 100
                    : 0;

                return (
                  <li key={milestone.count} className="relative flex items-start gap-3.5 pb-3.5 last:pb-0">
                    {/* Vertical Connector Spine (│) */}
                    {!isLast && (
                      <span
                        aria-hidden="true"
                        className={`absolute left-[13px] top-7 bottom-0 w-0.5 ${
                          completed
                            ? 'bg-emerald-500'
                            : isNextActive
                              ? 'bg-gradient-to-b from-[#D19B43] to-slate-200'
                              : 'bg-slate-200'
                        }`}
                      />
                    )}

                    {/* Status Node Icon (✅ / 🔓 / 🔒) */}
                    <div
                      className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center shrink-0 border-2 ${
                        completed
                          ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                          : isNextActive
                            ? 'bg-[#D19B43]/15 border-[#D19B43] text-[#57296D]'
                            : 'bg-slate-50 border-slate-200 text-slate-400'
                      }`}
                    >
                      {completed ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : isNextActive ? (
                        <Unlock className="w-3.5 h-3.5" />
                      ) : (
                        <Lock className="w-3.5 h-3.5" />
                      )}
                    </div>

                    {/* Milestone Content */}
                    <div
                      className={`flex-1 min-w-0 rounded-xl px-3 py-2 border transition-colors ${
                        completed
                          ? 'bg-emerald-50/45 border-emerald-200/70'
                          : isNextActive
                            ? 'bg-[#57296D]/[0.04] border-[#D19B43]/50'
                            : 'bg-slate-50/60 border-slate-200/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`font-mono text-xs font-black px-1.5 py-0.5 rounded ${
                              completed
                                ? 'bg-emerald-100 text-emerald-800'
                                : isNextActive
                                  ? 'bg-[#57296D] text-white'
                                  : 'bg-slate-200/80 text-slate-600'
                            }`}
                          >
                            {milestone.count}
                          </span>
                          <span
                            className={`text-xs font-extrabold truncate ${
                              completed
                                ? 'text-slate-900'
                                : isNextActive
                                  ? 'text-[#301B3D]'
                                  : 'text-slate-500'
                            }`}
                          >
                            {milestone.title}
                          </span>
                        </div>
                        <span
                          className={`text-[10px] font-extrabold uppercase tracking-wider shrink-0 ${
                            completed
                              ? 'text-emerald-700'
                              : isNextActive
                                ? 'text-[#9a6b1f]'
                                : 'text-slate-400'
                          }`}
                        >
                          {completed ? 'Done' : isNextActive ? 'In Progress' : 'Locked'}
                        </span>
                      </div>

                      {/* Live Progress Bar for the Active Next Milestone (like ████████░░ 65/80) */}
                      {isNextActive && (
                        <div className="mt-2 space-y-1">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 rounded-full bg-[#EEEDEA] overflow-hidden">
                              <motion.div
                                initial={prefersReducedMotion ? { width: `${activePercent}%` } : { width: 0 }}
                                animate={{ width: `${activePercent}%` }}
                                transition={{ duration: prefersReducedMotion ? 0 : 0.75, ease: 'easeOut' }}
                                className="h-full rounded-full bg-gradient-to-r from-[#57296D] to-[#D19B43]"
                              />
                            </div>
                            <span className="font-mono text-[11px] font-extrabold text-[#57296D] shrink-0">
                              {verifiedReferrals}/{milestone.count}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </div>

      {/* Authorized Signed Certificate PDF Viewer Modal */}
      <AnimatePresence>
        {previewBlobUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-[#301B3D]/70 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Certificate of Achievement preview"
          >
            <motion.div
              initial={prefersReducedMotion ? false : { scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { scale: 0.96, opacity: 0 }}
              className="bg-white rounded-2xl w-full max-w-4xl overflow-hidden shadow-2xl border border-[#D19B43]/50"
            >
              <div className="px-5 py-3.5 bg-[#301B3D] text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Award className="w-5 h-5 text-[#D19B43] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold truncate">
                      Certificate of Achievement — {certificate?.certificateId}
                    </div>
                    <div className="text-[11px] text-purple-200 truncate">
                      Issued to {certificate?.recipientName} on {certificate?.issueDate}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCertificatePdf('download')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#D19B43] text-[#301B3D] text-xs font-extrabold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(previewBlobUrl);
                      setPreviewBlobUrl('');
                    }}
                    aria-label="Close certificate preview"
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="bg-[#EEEDEA] p-3">
                <iframe
                  title="Certificate of Achievement PDF"
                  src={previewBlobUrl}
                  className="w-full h-[70vh] rounded-xl border border-slate-300 bg-white"
                />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};

export default GrowthAchievementsSection;
