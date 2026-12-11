import { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Mail,
  Lock,
  User,
  Phone,
  Building2,
  MessageCircle,
} from 'lucide-react';
import { supabase } from '../lib/supabase';

const WHATSAPP_APPROVAL_NUMBER = '918778317180';
const WHATSAPP_APPROVAL_DISPLAY = '+91 8778317180';

const WorkspaceLogin = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialInvite = (searchParams.get('invite') || '').trim().toUpperCase();
  const [mode, setMode] = useState(initialInvite ? 'register' : 'signin'); // 'signin' | 'register' | 'register_done' | 'forgot'

  // Form states
  const [fullName, setFullName] = useState('');
  const [college, setCollege] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState(initialInvite);
  const [showPassword, setShowPassword] = useState(false);

  // Status states
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  // If already signed in with a valid, server-verified Approved Growth Partner session, redirect directly
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled || !session?.access_token) return;
      try {
        const res = await fetch('/api/submit-payment-utr', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'growth_partner_session' })
        });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && data.authorized) {
          navigate('/workspace/home', { replace: true });
        }
      } catch {
        // Stay on login page
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  const resetMessages = () => {
    setError(null);
    setSuccessMsg(null);
  };

  const switchMode = (nextMode) => {
    resetMessages();
    setMode(nextMode);
  };

  const handleSignIn = async (e) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);

    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanPassword = (password || '').trim();

    try {
      const { data, error: authErr } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: cleanPassword,
      });

      if (authErr || !data?.session?.access_token) {
        throw new Error(authErr?.message || 'Invalid email or password.');
      }

      // Server-side authoritative verification (role + Approved status from server-only app_metadata / DB)
      const verifyRes = await fetch('/api/submit-payment-utr', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${data.session.access_token}`
        },
        body: JSON.stringify({ action: 'growth_partner_session' })
      });

      const verifyData = await verifyRes.json().catch(() => ({}));
      if (!verifyRes.ok || !verifyData.authorized) {
        await supabase.auth.signOut();
        throw new Error(
          verifyData.error || 'Your account is not authorized to access the Growth Partner workspace.'
        );
      }

      // Directly redirect to /workspace/home (no intermediate screen)
      navigate('/workspace/home', { replace: true });
    } catch (err) {
      setError(err.message || 'Sign in failed. Check your credentials and try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    resetMessages();

    const cleanName = fullName.trim();
    const cleanCollege = college.trim();
    const cleanPhone = phone.replace(/\D/g, '');
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanName) {
      setError('Enter your full name to continue.');
      return;
    }
    if (!cleanCollege) {
      setError('Enter your college or institution name.');
      return;
    }
    if (cleanPhone.length < 10) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid Gmail address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/submit-payment-utr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'growth_partner_register',
          fullName: cleanName,
          college: cleanCollege,
          phone: phone.trim(),
          email: cleanEmail,
          password,
          inviteCode: inviteCode.trim().toUpperCase(),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Registration failed. Please try again.');
      }

      setPassword('');
      setMode('register_done');
    } catch (err) {
      setError(err.message || 'Unable to save registration. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const buildPartnerWhatsAppUrl = () => {
    const roleLabel = inviteCode.trim() ? 'Growth Associate' : 'Growth Partner';
    const message = [
      `Hi DAKH Team, I have registered as a ${roleLabel}.`,
      '',
      `Name: ${fullName.trim()}`,
      `College: ${college.trim()}`,
      `Mobile Number: ${phone.trim()}`,
      `Gmail: ${email.trim().toLowerCase()}`,
      ...(inviteCode.trim() ? [`Team Invite Code: ${inviteCode.trim().toUpperCase()}`] : []),
      '',
      `Please verify my details and approve my ${roleLabel} Workspace access.`
    ].join('\n');
    return `https://wa.me/${WHATSAPP_APPROVAL_NUMBER}?text=${encodeURIComponent(message)}`;
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    resetMessages();
    if (!email.trim()) {
      setError('Enter your registered email address.');
      return;
    }

    setLoading(true);
    try {
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
        redirectTo: `${window.location.origin}/workspace`,
      });
      if (resetErr) throw resetErr;
      setSuccessMsg('Password reset link sent. Check your email inbox.');
    } catch (err) {
      setError(err.message || 'Could not send reset link.');
    } finally {
      setLoading(false);
    }
  };

  const inputBase =
    'w-full pl-11 pr-4 py-3 rounded-xl bg-slate-50/90 border border-slate-200/90 text-slate-900 placeholder-slate-400 text-sm font-medium focus:bg-white focus:border-purple-600 focus:ring-4 focus:ring-purple-600/10 focus:outline-none transition-all';

  return (
    <div className="min-h-[100dvh] w-full bg-[#f6f5fa] p-3 sm:p-5 lg:p-6 flex items-stretch justify-center">
      <div className="w-full max-w-[1380px] grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-stretch">
        {/* LEFT EDITORIAL SHOWCASE PANEL */}
        <aside className="relative lg:col-span-7 min-h-[300px] lg:min-h-full rounded-[28px] overflow-hidden bg-[#170929] flex flex-col justify-between p-6 sm:p-10 lg:p-12 shadow-[0_24px_60px_-20px_rgba(23,9,41,0.35)]">
          {/* Full-Bleed Authentic Team Photograph */}
          <img
            src="/workspace-team.jpg"
            alt="DAKH Growth Partner team collaborating"
            className="absolute inset-0 w-full h-full object-cover object-center scale-[1.01]"
          />

          {/* Disciplined Bottom-Weighted Editorial Scrim */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#120622]/95 via-[#120622]/40 to-[#120622]/30" />

          {/* Top Crisp DAKH Brand Lockup */}
          <div className="relative z-10 flex items-center justify-between">
            <Link
              to="/"
              className="inline-flex items-center gap-3 bg-white/95 backdrop-blur-md pl-3 pr-5 py-2.5 rounded-2xl shadow-lg border border-white/70 hover:bg-white transition-colors"
            >
              <img
                src="/dakh-navbar-logo.png"
                alt="DAKH Edu Solutions Logo"
                className="w-9 h-9 object-contain shrink-0"
              />
              <div className="leading-none">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-lg font-black text-slate-950 tracking-tight">DAKH</span>
                  <span className="text-sm font-bold text-purple-700">Workspace</span>
                </div>
                <span className="block text-[11px] font-semibold text-slate-500 mt-0.5">
                  Edu Solutions
                </span>
              </div>
            </Link>
          </div>

          {/* Bottom Editorial Typography & Pillars */}
          <div className="relative z-10 max-w-xl mt-16 lg:mt-0">
            <h1 className="text-3xl sm:text-4xl lg:text-[46px] font-extrabold text-white tracking-tight leading-[1.08]">
              Together, we build a better future.
            </h1>
            <p className="text-slate-200/90 text-sm sm:text-base mt-3.5 leading-relaxed max-w-md">
              The dedicated Growth Partner workspace for outreach, partnerships, and measurable impact.
            </p>

            {/* Clean Architectural Footer Strip */}
            <div className="mt-8 pt-5 border-t border-white/15 grid grid-cols-3 gap-4 max-w-md">
              <div>
                <div className="text-white font-bold text-sm">Learn</div>
                <div className="text-slate-300/80 text-xs mt-0.5">Real-world playbooks</div>
              </div>
              <div>
                <div className="text-white font-bold text-sm">Build</div>
                <div className="text-slate-300/80 text-xs mt-0.5">Lasting partnerships</div>
              </div>
              <div>
                <div className="text-white font-bold text-sm">Earn</div>
                <div className="text-slate-300/80 text-xs mt-0.5">Performance rewards</div>
              </div>
            </div>
          </div>
        </aside>

        {/* RIGHT WORKSPACE AUTHENTICATION COLUMN */}
        <main className="lg:col-span-5 flex flex-col justify-between py-2 sm:py-3 px-1 sm:px-3">
          {/* Top Navigation Bar */}
          <div className="flex items-center justify-between px-1">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-950 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Home
            </Link>
            <span className="text-xs font-bold text-purple-700 bg-purple-100/80 px-3 py-1 rounded-full">
              Growth Partner Portal
            </span>
          </div>

          {/* Elevated Crisp White Auth Surface */}
          <div className="w-full max-w-[440px] mx-auto my-6 lg:my-auto bg-white rounded-[24px] border border-slate-200/80 shadow-[0_18px_50px_-18px_rgba(15,23,42,0.10)] p-7 sm:p-9">
            <div>
              {/* Crisp Mode Switcher (Sign in / Register) */}
                {mode !== 'forgot' && mode !== 'register_done' && (
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/70 mb-7">
                    <button
                      type="button"
                      onClick={() => switchMode('signin')}
                      className={`py-2.5 rounded-lg text-sm font-bold transition-all cursor-pointer ${
                        mode === 'signin'
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Sign in
                    </button>
                    <button
                      type="button"
                      onClick={() => switchMode('register')}
                      className={`py-2.5 rounded-lg text-sm font-bold transition-all cursor-pointer ${
                        mode === 'register'
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Register
                    </button>
                  </div>
                )}

                <AnimatePresence mode="wait">
                  {mode === 'signin' && (
                    <motion.form
                      key="signin"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.16 }}
                      onSubmit={handleSignIn}
                      className="space-y-5"
                    >
                      <div>
                        <h2 className="text-2xl sm:text-[28px] font-extrabold text-slate-950 tracking-tight leading-tight">
                          Welcome back
                        </h2>
                        <p className="text-slate-500 text-sm mt-1">
                          Sign in with your Growth Partner credentials.
                        </p>
                      </div>

                      {error && (
                        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm font-medium flex items-start gap-2.5">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                          <span>{error}</span>
                        </div>
                      )}

                      {successMsg && (
                        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-medium flex items-start gap-2.5">
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                          <span>{successMsg}</span>
                        </div>
                      )}

                      <div>
                        <label htmlFor="gp-email" className="block text-xs font-bold text-slate-700 mb-1.5">
                          Email address
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="gp-email"
                            type="email"
                            required
                            autoComplete="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="partner@example.com"
                            className={inputBase}
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label htmlFor="gp-password" className="block text-xs font-bold text-slate-700">
                            Password
                          </label>
                          <button
                            type="button"
                            onClick={() => switchMode('forgot')}
                            className="text-xs font-semibold text-purple-700 hover:text-purple-900 transition-colors cursor-pointer"
                          >
                            Forgot password?
                          </button>
                        </div>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="gp-password"
                            type={showPassword ? 'text' : 'password'}
                            required
                            autoComplete="current-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Enter your password"
                            className={`${inputBase} pr-11`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label htmlFor="reg-invite" className="block text-xs font-bold text-slate-700 mb-1.5">
                          Team Invite Code <span className="font-medium text-slate-400">(Optional — for Growth Associates)</span>
                        </label>
                        <input
                          id="reg-invite"
                          type="text"
                          value={inviteCode}
                          onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                          placeholder="e.g. TEAM-A1B2C3 (leave blank for Growth Partner)"
                          className="w-full px-4 py-3 rounded-xl bg-slate-50/90 border border-slate-200/90 text-slate-900 placeholder-slate-400 text-sm font-medium focus:bg-white focus:border-purple-600 focus:ring-4 focus:ring-purple-600/10 focus:outline-none transition-all uppercase"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full py-3.5 px-5 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] active:bg-[#4c1d95] disabled:opacity-60 text-white font-bold text-sm shadow-[0_8px_20px_-6px_rgba(109,40,217,0.45)] transition-all flex items-center justify-center gap-2 cursor-pointer"
                      >
                        {loading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            Signing in...
                          </>
                        ) : (
                          'Sign in to workspace'
                        )}
                      </button>
                    </motion.form>
                  )}

                  {mode === 'register' && (
                    <motion.form
                      key="register"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.16 }}
                      onSubmit={handleRegister}
                      className="space-y-4"
                    >
                      <div>
                        <h2 className="text-2xl sm:text-[26px] font-extrabold text-slate-950 tracking-tight leading-tight">
                          Join as Growth Partner
                        </h2>
                        <p className="text-slate-500 text-sm mt-1">
                          Fill in your details and share with our team for verification.
                        </p>
                      </div>

                      {error && (
                        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm font-medium flex items-start gap-2.5">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                          <span>{error}</span>
                        </div>
                      )}

                      <div>
                        <label htmlFor="reg-name" className="block text-xs font-bold text-slate-700 mb-1.5">
                          Name
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-name"
                            type="text"
                            required
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder="Enter your full name"
                            className={inputBase}
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="reg-college" className="block text-xs font-bold text-slate-700 mb-1.5">
                          College
                        </label>
                        <div className="relative">
                          <Building2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-college"
                            type="text"
                            required
                            value={college}
                            onChange={(e) => setCollege(e.target.value)}
                            placeholder="Enter your college / institution"
                            className={inputBase}
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="reg-phone" className="block text-xs font-bold text-slate-700 mb-1.5">
                          Mobile Number
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-phone"
                            type="tel"
                            required
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            placeholder="Enter your 10-digit mobile number"
                            className={inputBase}
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="reg-email" className="block text-xs font-bold text-slate-700 mb-1.5">
                          Gmail
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-email"
                            type="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="yourname@gmail.com"
                            className={inputBase}
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="reg-password" className="block text-xs font-bold text-slate-700 mb-1.5">
                          Password
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-password"
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={6}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Create a password (min 6 characters)"
                            className={`${inputBase} pr-11`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label htmlFor="reg-invite" className="block text-xs font-bold text-slate-700 mb-1.5">
                          Team Invite Code <span className="font-medium text-slate-400">(Optional — for Growth Associates)</span>
                        </label>
                        <input
                          id="reg-invite"
                          type="text"
                          value={inviteCode}
                          onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                          placeholder="e.g. TEAM-A1B2C3 (leave blank for Growth Partner)"
                          className="w-full px-4 py-3 rounded-xl bg-slate-50/90 border border-slate-200/90 text-slate-900 placeholder-slate-400 text-sm font-medium focus:bg-white focus:border-purple-600 focus:ring-4 focus:ring-purple-600/10 focus:outline-none transition-all uppercase"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full py-3.5 px-5 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] active:bg-[#4c1d95] disabled:opacity-60 text-white font-bold text-sm shadow-[0_8px_20px_-6px_rgba(109,40,217,0.45)] transition-all flex items-center justify-center gap-2 cursor-pointer"
                      >
                        {loading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            Registering...
                          </>
                        ) : (
                          'Register'
                        )}
                      </button>
                    </motion.form>
                  )}

                  {mode === 'register_done' && (
                    <motion.div
                      key="register_done"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18 }}
                      className="space-y-5"
                    >
                      <div>
                        <div className="inline-flex items-center gap-2 text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full text-xs font-bold mb-3">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Registration ready to share
                        </div>
                        <h2 className="text-2xl font-extrabold text-slate-950 tracking-tight leading-tight">
                          Share your registration for approval
                        </h2>
                        <p className="text-slate-600 text-sm mt-2 leading-relaxed">
                          Click the button below to share your registration with{' '}
                          <span className="font-bold text-slate-900">{WHATSAPP_APPROVAL_DISPLAY}</span>.
                          Our team will verify your details and approve your Growth Partner access.
                        </p>
                      </div>

                      {/* Entered Details Summary */}
                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2 text-xs sm:text-sm">
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-500 font-medium">Name</span>
                          <span className="text-slate-900 font-bold text-right">{fullName}</span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-500 font-medium">College</span>
                          <span className="text-slate-900 font-bold text-right">{college}</span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-500 font-medium">Mobile</span>
                          <span className="text-slate-900 font-bold text-right">{phone}</span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-500 font-medium">Gmail</span>
                          <span className="text-slate-900 font-bold text-right truncate">{email}</span>
                        </div>
                      </div>

                      {/* WhatsApp Share CTA */}
                      <a
                        href={buildPartnerWhatsAppUrl()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full py-3.5 px-5 rounded-xl bg-[#16a34a] hover:bg-[#15803d] text-white font-bold text-sm shadow-[0_8px_20px_-6px_rgba(22,163,74,0.45)] transition-all flex items-center justify-center gap-2"
                      >
                        <MessageCircle className="w-4 h-4" />
                        Share Registration on {WHATSAPP_APPROVAL_DISPLAY}
                      </a>

                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs sm:text-sm">
                        <button
                          type="button"
                          onClick={() => switchMode('register')}
                          className="text-slate-500 font-semibold hover:text-slate-900 transition-colors cursor-pointer"
                        >
                          Edit details
                        </button>
                        <button
                          type="button"
                          onClick={() => switchMode('signin')}
                          className="text-purple-700 font-bold hover:text-purple-900 transition-colors cursor-pointer"
                        >
                          Back to sign in
                        </button>
                      </div>
                    </motion.div>
                  )}

                  {mode === 'forgot' && (
                    <motion.form
                      key="forgot"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.16 }}
                      onSubmit={handleForgotPassword}
                      className="space-y-5"
                    >
                      <div>
                        <h2 className="text-2xl sm:text-[28px] font-extrabold text-slate-950 tracking-tight">
                          Reset password
                        </h2>
                        <p className="text-slate-500 text-sm mt-1">
                          Enter your registered email and we&apos;ll send a password reset link.
                        </p>
                      </div>

                      {error && (
                        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm font-medium flex items-start gap-2.5">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                          <span>{error}</span>
                        </div>
                      )}

                      {successMsg && (
                        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-medium flex items-start gap-2.5">
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                          <span>{successMsg}</span>
                        </div>
                      )}

                      <div>
                        <label htmlFor="reset-email" className="block text-xs font-bold text-slate-700 mb-1.5">
                          Registered email address
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reset-email"
                            type="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="partner@example.com"
                            className={inputBase}
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="reg-invite" className="block text-xs font-bold text-slate-700 mb-1.5">
                          Team Invite Code <span className="font-medium text-slate-400">(Optional — for Growth Associates)</span>
                        </label>
                        <input
                          id="reg-invite"
                          type="text"
                          value={inviteCode}
                          onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                          placeholder="e.g. TEAM-A1B2C3 (leave blank for Growth Partner)"
                          className="w-full px-4 py-3 rounded-xl bg-slate-50/90 border border-slate-200/90 text-slate-900 placeholder-slate-400 text-sm font-medium focus:bg-white focus:border-purple-600 focus:ring-4 focus:ring-purple-600/10 focus:outline-none transition-all uppercase"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full py-3.5 px-5 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-60 text-white font-bold text-sm shadow-[0_8px_20px_-6px_rgba(109,40,217,0.45)] transition-all flex items-center justify-center gap-2 cursor-pointer"
                      >
                        {loading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            Sending link...
                          </>
                        ) : (
                          'Send reset link'
                        )}
                      </button>

                      <div className="pt-3 border-t border-slate-100 text-center text-sm text-slate-500">
                        Remember your password?{' '}
                        <button
                          type="button"
                          onClick={() => switchMode('signin')}
                          className="text-purple-700 font-bold hover:text-purple-900 transition-colors cursor-pointer"
                        >
                          Back to sign in
                        </button>
                      </div>
                    </motion.form>
                  )}
                </AnimatePresence>
            </div>
          </div>

          {/* Minimal Footer */}
          <div className="text-center text-xs text-slate-400">
            © {new Date().getFullYear()} DAKH Edu Solutions
          </div>
        </main>
      </div>
    </div>
  );
};

export default WorkspaceLogin;
