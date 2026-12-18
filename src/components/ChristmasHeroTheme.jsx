import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Gift, Sparkles, X, ArrowRight, Copy, Check } from 'lucide-react';
import {
  CHRISTMAS_GIFT_COUPON_CODE,
  CHRISTMAS_GIFT_OFFER_PRICE
} from '../config/seasonalTheme';

// Deterministic lightweight snowflake definitions
const SNOWFLAKES = [
  { id: 0, left: '5%', size: 5, duration: 9.5, delay: 0.2, opacity: 0.75, drift: 12 },
  { id: 1, left: '12%', size: 6, duration: 11.2, delay: 1.4, opacity: 0.65, drift: -14 },
  { id: 2, left: '19%', size: 4, duration: 8.6, delay: 2.1, opacity: 0.7, drift: 10 },
  { id: 3, left: '27%', size: 6, duration: 10.4, delay: 0.7, opacity: 0.55, drift: -10 },
  { id: 4, left: '35%', size: 4, duration: 12.1, delay: 3.0, opacity: 0.6, drift: 14 },
  { id: 5, left: '43%', size: 5, duration: 9.8, delay: 1.8, opacity: 0.5, drift: -12 },
  { id: 6, left: '51%', size: 6, duration: 11.5, delay: 0.4, opacity: 0.55, drift: 10 },
  { id: 7, left: '59%', size: 4, duration: 8.9, delay: 2.6, opacity: 0.6, drift: -10 },
  { id: 8, left: '66%', size: 6, duration: 10.8, delay: 1.1, opacity: 0.65, drift: 14 },
  { id: 9, left: '74%', size: 5, duration: 9.2, delay: 3.4, opacity: 0.7, drift: -12 },
  { id: 10, left: '82%', size: 6, duration: 11.9, delay: 0.9, opacity: 0.6, drift: 10 },
  { id: 11, left: '90%', size: 4, duration: 8.4, delay: 2.2, opacity: 0.75, drift: -12 },
  { id: 12, left: '16%', size: 3, duration: 13.0, delay: 4.1, opacity: 0.5, drift: 8 },
  { id: 13, left: '69%', size: 3, duration: 12.4, delay: 3.8, opacity: 0.55, drift: -8 }
];

// Subtle warm festive glow points locked inside the 16:9 village scene
const FAIRY_GLOWS = [
  { id: 'g1', top: '11%', left: '8%', size: 12, delay: 0 },
  { id: 'g2', top: '16%', left: '14%', size: 10, delay: 0.7 },
  { id: 'g3', top: '63%', left: '10%', size: 14, delay: 1.2 },
  { id: 'g4', top: '80%', left: '21%', size: 12, delay: 0.4 },
  { id: 'g5', top: '39%', left: '10%', size: 15, delay: 0.9 }
];

// Golden magic dust & stars rising out of the opened gift box
const MAGIC_RISING_SPARKLES = Array.from({ length: 22 }, (_, idx) => {
  const spread = ((idx % 11) - 5) * 26;
  const height = -115 - (idx % 4) * 38;
  const colors = ['#FDE68A', '#F59E0B', '#D19B43', '#FFFFFF', '#FBBF24', '#F87171'];
  return {
    id: idx,
    x: spread + (idx % 2 === 0 ? 8 : -8),
    y: height,
    size: idx % 3 === 0 ? 8 : 5,
    color: colors[idx % colors.length],
    delay: 0.22 + (idx % 6) * 0.06,
    duration: 1.15 + (idx % 3) * 0.25
  };
});

// Local golden burst on Santa's hero gift box right as the user clicks
const HERO_BOX_SPARKS = Array.from({ length: 14 }, (_, idx) => {
  const angle = -Math.PI + (idx / 13) * Math.PI;
  const dist = 62 + (idx % 3) * 28;
  return {
    id: idx,
    x: Math.round(Math.cos(angle) * dist),
    y: Math.round(Math.sin(angle) * dist) - 22,
    size: idx % 2 === 0 ? 8 : 5,
    delay: (idx % 3) * 0.025
  };
});

/**
 * Full Christmas Hero Scene:
 * - Zero artificial bounding boxes or pasted-on pills.
 * - Realistic angled parchment hangtag tied with golden twine right beneath Santa's bow.
 * - Entire red gift box is seamlessly clickable with warm golden glow on hover.
 */
export const ChristmasHeroScene = ({ onOpenGift }) => {
  const prefersReducedMotion = useReducedMotion();
  const [bursting, setBursting] = useState(false);

  const handleGiftClick = () => {
    if (prefersReducedMotion) {
      onOpenGift();
      return;
    }
    setBursting(true);
    setTimeout(() => {
      onOpenGift();
      setTimeout(() => setBursting(false), 450);
    }, 320);
  };

  return (
    <div className="absolute inset-0 z-0 overflow-hidden select-none bg-gradient-to-b from-[#faf8ff] via-[#f7f4fc] to-[#f4f1fa]">
      {/* Mobile & Tablet (< lg): Clean snowy village full-bleed backdrop */}
      <div className="lg:hidden absolute inset-0 pointer-events-none">
        <picture>
          <source srcSet="/christmas-hero-bg.webp" type="image/webp" />
          <img
            src="/christmas-hero-bg.webp"
            alt=""
            aria-hidden="true"
            fetchPriority="high"
            decoding="async"
            className="w-full h-full object-cover object-[18%_bottom]"
          />
        </picture>
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-white/85 via-white/70 to-white/45"
        />
      </div>

      {/* Desktop (lg+): Aspect-locked 16:9 bottom-anchored stage (zero Santa/gift cropping, zero drift) */}
      <div className="hidden lg:flex absolute inset-0 items-end justify-center overflow-hidden pointer-events-none">
        <div className="relative w-full aspect-[16/9] max-h-full max-w-[1920px] mx-auto">
          <picture>
            <source srcSet="/christmas-hero-bg.webp" type="image/webp" />
            <img
              src="/christmas-hero-bg.webp"
              alt=""
              aria-hidden="true"
              fetchPriority="high"
              decoding="async"
              className="w-full h-full object-cover object-bottom block"
            />
          </picture>

          {/* Soft center readability scrim */}
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse 36% 64% at 48% 45%, rgba(255,255,255,0.88) 0%, rgba(255,255,255,0.52) 58%, rgba(255,255,255,0) 100%)'
            }}
          />

          {/* Subtle twinkling golden festive glows */}
          {!prefersReducedMotion &&
            FAIRY_GLOWS.map((glow) => (
              <motion.span
                key={glow.id}
                aria-hidden="true"
                style={{ top: glow.top, left: glow.left, width: glow.size, height: glow.size }}
                animate={{ opacity: [0.3, 0.9, 0.3], scale: [0.85, 1.25, 0.85] }}
                transition={{ duration: 2.8, delay: glow.delay, repeat: Infinity, ease: 'easeInOut' }}
                className="absolute rounded-full bg-amber-300/80 blur-[4px]"
              />
            ))}

          {/* Seamless Full Gift Box Click Area (NO visible outer rectangle!) */}
          <motion.button
            type="button"
            onClick={handleGiftClick}
            aria-label="Open Your Gift"
            whileHover={prefersReducedMotion ? undefined : { scale: 1.02 }}
            whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
            className="pointer-events-auto group absolute left-[72%] top-[52%] w-[26.5%] h-[39%] z-20 flex items-center justify-center cursor-pointer focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-400/70 rounded-2xl"
          >
            {/* Soft warm golden radiance ONLY on hover or click (no ugly border!) */}
            <span
              aria-hidden="true"
              className={`absolute inset-2 rounded-full blur-2xl transition-opacity duration-500 ${
                bursting
                  ? 'opacity-90 bg-amber-300/65'
                  : 'opacity-0 group-hover:opacity-65 bg-amber-300/40'
              }`}
            />

            {/* Golden Light Burst from the gift lid on click */}
            <AnimatePresence>
              {bursting && !prefersReducedMotion && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-[12%] left-1/2 -translate-x-1/2 flex items-center justify-center"
                >
                  <motion.span
                    initial={{ scale: 0.3, opacity: 0.9 }}
                    animate={{ scale: 2.4, opacity: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.45, ease: 'easeOut' }}
                    className="w-24 h-24 rounded-full bg-radial from-[#FEF08A] via-[#D19B43]/60 to-transparent blur-md"
                  />
                  {HERO_BOX_SPARKS.map((s) => (
                    <motion.span
                      key={s.id}
                      initial={{ x: 0, y: 0, opacity: 1, scale: 0.5 }}
                      animate={{ x: s.x, y: s.y, opacity: [1, 1, 0], scale: [0.5, 1.3, 0.7] }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.55, delay: s.delay, ease: 'easeOut' }}
                      style={{ width: s.size, height: s.size }}
                      className="absolute rounded-full bg-gradient-to-tr from-[#D19B43] to-[#FEF08A] shadow-[0_0_10px_rgba(250,204,21,0.95)]"
                    />
                  ))}
                </span>
              )}
            </AnimatePresence>

            {/* Realistic Handcrafted Cream Parchment Hangtag tied under Santa's Bow */}
            <motion.span
              style={{ transformOrigin: '50% 0%' }}
              animate={
                bursting && !prefersReducedMotion
                  ? { rotate: [-6, -24, 14, -6], y: [0, -10, 0] }
                  : prefersReducedMotion
                    ? { rotate: -6 }
                    : { rotate: [-7, -4.5, -7] }
              }
              transition={
                bursting
                  ? { duration: 0.35, ease: 'easeOut' }
                  : { duration: 4.2, repeat: Infinity, ease: 'easeInOut' }
              }
              className="relative -mt-2 ml-4 flex flex-col items-center drop-shadow-[0_14px_22px_rgba(68,14,14,0.48)] group-hover:drop-shadow-[0_18px_28px_rgba(209,155,67,0.55)] transition-all duration-300"
            >
              {/* Delicate Golden Twine connecting tag to the golden bow */}
              <span
                aria-hidden="true"
                className="w-[2px] h-5 bg-gradient-to-b from-[#F5D487] to-[#B45309] -mb-1.5 z-10 rounded-full"
              />

              {/* Parchment Card Tag with brass grommet & classic embossed inner rule */}
              <span
                className="relative px-4 xl:px-5 pt-4 pb-3.5 xl:pt-5 xl:pb-4 rounded-xl bg-gradient-to-br from-[#FFFDF7] via-[#FBF1DC] to-[#EFE0BE] border border-[#D4A44C]/90"
                style={{
                  boxShadow:
                    'inset 0 1px 0 rgba(255,255,255,0.9), inset 0 -2px 6px rgba(180,120,40,0.18)'
                }}
              >
                {/* Brass Eyelet Hole */}
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 left-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[#6b1414] ring-2 ring-[#D19B43] shadow-inner"
                />
                {/* Fine inner gold border frame */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-1.5 rounded-lg border border-[#D19B43]/35"
                />

                <span
                  className="relative block text-center text-base xl:text-xl font-black leading-[1.12] text-[#7F1D1D] tracking-tight"
                  style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
                >
                  Open
                  <br />
                  Your Gift
                </span>

                {/* Subtle decorative gold flourish */}
                <span
                  aria-hidden="true"
                  className="mt-1.5 mx-auto block w-10 h-[1.5px] bg-gradient-to-r from-transparent via-[#C58E32] to-transparent"
                />
              </span>
            </motion.span>
          </motion.button>
        </div>
      </div>

      {/* Top & bottom seamless blend gradients */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-white/80 via-white/30 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-white/80 to-transparent"
      />

      {/* Smooth lightweight snowfall */}
      {!prefersReducedMotion &&
        SNOWFLAKES.map((flake) => (
          <motion.span
            key={flake.id}
            aria-hidden="true"
            initial={{ y: -20, x: 0, opacity: 0 }}
            animate={{
              y: ['0vh', '104vh'],
              x: [0, flake.drift, 0],
              opacity: [0, flake.opacity, flake.opacity, 0]
            }}
            transition={{
              duration: flake.duration,
              delay: flake.delay,
              repeat: Infinity,
              ease: 'linear'
            }}
            style={{
              left: flake.left,
              width: flake.size,
              height: flake.size
            }}
            className="pointer-events-none absolute top-0 rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.95)]"
          />
        ))}
    </div>
  );
};

/**
 * Compact responsive "Open Your Gift" button for mobile & tablet viewports.
 */
export const ChristmasMobileGiftButton = ({ onOpenGift }) => (
  <button
    type="button"
    onClick={onOpenGift}
    className="lg:hidden mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-[#B91C1C] via-[#991B1B] to-[#B45309] text-white text-xs sm:text-sm font-extrabold shadow-lg shadow-amber-900/20 border border-amber-300/70 hover:brightness-110 transition-all cursor-pointer"
  >
    <Gift className="w-4 h-4 text-amber-200" />
    <span>Open Your Gift</span>
  </button>
);

/**
 * Magical Gift Box Unboxing Modal:
 * 1. Animated 3D-styled Red Velvet & Gold Gift Box shakes, then its lid lifts & tilts open!
 * 2. A radiant golden magic light cone + 22 golden sparkles erupt from inside the opened box.
 * 3. The golden coupon ticket (`SANTA349` — ₹349 Online 1-Month Internship) magically levitates
 *    UP out of the box!
 * 4. Reveals the warm DAKH Christmas & New Year greeting + Register for ₹349 & Continue Exploring.
 */
export const ChristmasGiftModal = ({ isOpen, onClose }) => {
  const prefersReducedMotion = useReducedMotion();
  const [copiedCode, setCopiedCode] = useState(false);

  const handleCopyCoupon = async () => {
    try {
      await navigator.clipboard.writeText(CHRISTMAS_GIFT_COUPON_CODE);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Ignore clipboard fallback
    }
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-labelledby="christmas-gift-heading"
          className="fixed inset-0 z-50 bg-[#1a0d24]/75 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
        >
          <motion.div
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 24 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 14 }}
            transition={{ duration: 0.35, ease: 'easeOut' }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-lg rounded-3xl bg-gradient-to-b from-[#241033] via-[#321747] to-[#230f30] border-2 border-[#D19B43]/75 shadow-[0_30px_90px_rgba(0,0,0,0.65)] overflow-hidden p-6 sm:p-8 text-center text-white"
          >
            {/* Subtle ambient gold top glow */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-64 rounded-full bg-[#D19B43]/25 blur-3xl"
            />

            {/* Close Button */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close festive message"
              className="absolute top-4 right-4 z-20 p-2 rounded-full text-purple-200/75 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            {/* ================= MAGICAL OPENING GIFT BOX STAGE ================= */}
            <div className="relative mx-auto pt-4 pb-2 flex flex-col items-center justify-end min-h-[225px]">
              {/* Radiant Golden Magic Light Beam rising out of the box */}
              <motion.div
                aria-hidden="true"
                initial={prefersReducedMotion ? { opacity: 0.7 } : { opacity: 0, scaleY: 0.2 }}
                animate={{ opacity: [0.35, 0.85, 0.55], scaleY: 1 }}
                transition={{ duration: 0.9, delay: 0.25, ease: 'easeOut' }}
                style={{ transformOrigin: '50% 100%' }}
                className="pointer-events-none absolute bottom-12 left-1/2 -translate-x-1/2 w-64 h-48 bg-gradient-to-t from-[#F59E0B]/65 via-[#FDE68A]/35 to-transparent blur-xl rounded-t-full"
              />

              {/* Rising Golden Magic Sparkles */}
              {!prefersReducedMotion && (
                <div aria-hidden="true" className="pointer-events-none absolute bottom-16 left-1/2 -translate-x-1/2">
                  {MAGIC_RISING_SPARKLES.map((s) => (
                    <motion.span
                      key={s.id}
                      initial={{ x: 0, y: 0, opacity: 0, scale: 0.2 }}
                      animate={{
                        x: s.x,
                        y: s.y,
                        opacity: [0, 1, 1, 0],
                        scale: [0.2, 1.25, 0.8]
                      }}
                      transition={{
                        duration: s.duration,
                        delay: s.delay,
                        ease: 'easeOut'
                      }}
                      style={{
                        width: s.size,
                        height: s.size,
                        backgroundColor: s.color
                      }}
                      className="absolute rounded-full shadow-[0_0_10px_rgba(253,224,71,0.9)]"
                    />
                  ))}
                </div>
              )}

              {/* MAGICALLY LEVITATING GOLDEN COUPON TICKET (rises out of the opened box!) */}
              <motion.div
                initial={
                  prefersReducedMotion
                    ? { opacity: 1, y: 0, scale: 1 }
                    : { opacity: 0, y: 82, scale: 0.42 }
                }
                animate={
                  prefersReducedMotion
                    ? { opacity: 1, y: 0, scale: 1 }
                    : { opacity: 1, y: 0, scale: 1 }
                }
                transition={{
                  type: 'spring',
                  stiffness: 170,
                  damping: 16,
                  delay: prefersReducedMotion ? 0 : 0.42
                }}
                className="relative z-20 w-full max-w-[340px] mb-3"
              >
                <motion.div
                  animate={prefersReducedMotion ? undefined : { y: [0, -5, 0] }}
                  transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut', delay: 1.0 }}
                  className="rounded-2xl bg-gradient-to-br from-[#FFFDF7] via-[#FDF3D7] to-[#F6DF9F] border-2 border-[#D19B43] shadow-[0_14px_40px_rgba(245,158,11,0.45)] px-4 py-3.5 text-[#301B3D]"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold uppercase tracking-wider text-[#9A6B1F] mb-1.5">
                    <span className="inline-flex items-center gap-1">
                      <Sparkles className="w-3 h-3 text-[#D19B43]" />
                      Santa&apos;s Magic Internship Gift
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#57296D] text-white">
                      Online • 1 Month
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="text-left">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-xs text-slate-500 line-through font-bold">₹399</span>
                        <span className="text-2xl font-black text-[#7F1D1D] leading-none">
                          ₹{CHRISTMAS_GIFT_OFFER_PRICE}
                        </span>
                        <span className="text-[11px] font-extrabold text-[#57296D]">Only</span>
                      </div>
                      <div className="text-[10px] font-bold text-slate-600 mt-0.5">
                        Save ₹50 automatically!
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <code className="px-2.5 py-1.5 rounded-lg bg-white border border-[#D19B43] font-mono text-sm font-black text-[#57296D] tracking-wider shadow-xs">
                        {CHRISTMAS_GIFT_COUPON_CODE}
                      </code>
                      <button
                        type="button"
                        onClick={handleCopyCoupon}
                        aria-label="Copy coupon code"
                        className="p-2 rounded-lg bg-[#57296D] hover:bg-[#301B3D] text-white transition-colors cursor-pointer"
                      >
                        {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </motion.div>
              </motion.div>

              {/* ANIMATED 3D-STYLED RED VELVET & GOLD GIFT BOX (Lid lifts & tilts open!) */}
              <motion.div
                aria-hidden="true"
                initial={prefersReducedMotion ? false : { rotate: 0 }}
                animate={prefersReducedMotion ? undefined : { rotate: [0, -3, 3, -2, 0] }}
                transition={{ duration: 0.32, ease: 'easeInOut' }}
                className="relative z-10 w-36 h-20 flex flex-col items-center"
              >
                {/* Animated Lid + Golden Bow (lifts up & tilts open!) */}
                <motion.div
                  initial={prefersReducedMotion ? { y: -22, x: -16, rotate: -18 } : { y: 0, x: 0, rotate: 0 }}
                  animate={{ y: -22, x: -16, rotate: -18 }}
                  transition={{
                    type: 'spring',
                    stiffness: 150,
                    damping: 14,
                    delay: prefersReducedMotion ? 0 : 0.24
                  }}
                  style={{ transformOrigin: '0% 100%' }}
                  className="relative z-20 w-[152px] h-7 rounded-lg bg-gradient-to-r from-[#991B1B] via-[#DC2626] to-[#991B1B] border border-[#F5D487]/70 shadow-lg flex items-center justify-center"
                >
                  {/* Gold Ribbon on Lid */}
                  <span className="w-5 h-full bg-gradient-to-b from-[#FEF08A] via-[#D19B43] to-[#B45309]" />
                  {/* Twin Golden Bow Loops */}
                  <span className="absolute -top-3.5 left-1/2 -translate-x-[22px] w-6 h-4 rounded-full border-[3px] border-[#F5D487] bg-[#D19B43]/30 -rotate-18" />
                  <span className="absolute -top-3.5 left-1/2 -translate-x-[2px] w-6 h-4 rounded-full border-[3px] border-[#F5D487] bg-[#D19B43]/30 rotate-18" />
                </motion.div>

                {/* Glowing Interior Opening */}
                <div className="w-32 h-2.5 -mt-1 rounded-full bg-gradient-to-r from-[#F59E0B] via-[#FEF08A] to-[#F59E0B] blur-[2px] opacity-90" />

                {/* Gift Box Base */}
                <div className="relative w-36 h-14 -mt-1 rounded-b-xl bg-gradient-to-b from-[#B91C1C] via-[#991B1B] to-[#7F1D1D] border-x border-b border-[#F5D487]/50 shadow-[0_12px_25px_rgba(0,0,0,0.45)] flex items-center justify-center overflow-hidden">
                  {/* Vertical Gold Satin Ribbon */}
                  <span className="w-5 h-full bg-gradient-to-r from-[#B45309] via-[#FDE68A] to-[#B45309]" />
                </div>
              </motion.div>
            </div>

            {/* ================= WARM DAKH GREETING ================= */}
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: prefersReducedMotion ? 0 : 0.6 }}
              className="mt-3 space-y-2"
            >
              <h2
                id="christmas-gift-heading"
                className="text-xl sm:text-2xl font-black text-[#FDE68A] tracking-tight leading-snug"
              >
                Merry Christmas &amp; Happy New Year!
              </h2>

              <p className="text-sm sm:text-base font-semibold text-purple-100 leading-relaxed">
                May your dreams turn into achievements.
              </p>

              <div className="my-3 mx-auto w-20 h-0.5 bg-gradient-to-r from-transparent via-[#D19B43] to-transparent" />

              <div className="text-xs text-purple-200/90 space-y-0.5 font-medium">
                <p>With warm wishes,</p>
                <p className="font-extrabold text-white text-sm">DAKH Edu Solutions</p>
                <p className="text-[10px] font-bold uppercase tracking-widest text-[#F5D487]">
                  Building a Better Nation
                </p>
              </div>

              <div className="pt-4 flex flex-col sm:flex-row items-center justify-center gap-2.5">
                <Link
                  to={`/apply-internship?plan=Internship%20Program&mode=Online&coupon=${encodeURIComponent(CHRISTMAS_GIFT_COUPON_CODE)}`}
                  onClick={onClose}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-gradient-to-r from-[#D19B43] via-[#F59E0B] to-[#D19B43] hover:brightness-110 text-[#230f30] text-sm font-black shadow-lg shadow-amber-500/30 transition-all"
                >
                  <Gift className="w-4 h-4" />
                  <span>Claim ₹{CHRISTMAS_GIFT_OFFER_PRICE} Offer</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-3 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 text-sm font-bold transition-colors cursor-pointer"
                >
                  Continue Exploring
                </button>
              </div>
            </motion.div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
