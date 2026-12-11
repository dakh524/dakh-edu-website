import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  LogOut,
  Users,
  GraduationCap,
  Sparkles,
  ShieldCheck,
} from 'lucide-react';
import { supabase } from '../lib/supabase';

const COLD_CALLING_PORTAL_URL = 'https://cold-calling-p6i61xt3q-dakh524s-projects.vercel.app/login';

const ACCOUNT_TYPES = [
  {
    value: 'growth_partner',
    label: 'Growth Partner',
    description: 'Outreach, partnerships & referral workspace',
    icon: Users,
  },
  {
    value: 'intern',
    label: 'Intern / Student',
    description: 'LMS modules, projects & certificates',
    icon: GraduationCap,
  },
];

const WorkspaceLogin = () => {
  const navigate = useNavigate();

  const [mode, setMode] = useState('signin'); // 'signin' | 'register' | 'forgot'
  const [accountType, setAccountType] = useState('growth_partner');
  const [dropdownOpen, setDropdownOpen] = useState(false);

  // Form states
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Status states
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);
  const [partnerUser, setPartnerUser] = useState(null);

  // Check if a Growth Partner is already signed in
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        const role = session.user.user_metadata?.role;
        if (role === 'growth_partner') {
          setPartnerUser(session.user);
        }
      }
    });
  }, []);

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

    const cleanIdentifier = (email || '').trim();
    const cleanPassword = (password || '').trim();

    try {
      if (accountType === 'intern') {
        // Secure server-side student login (supports Intern ID or Email)
        const res = await fetch('/api/submit-payment-utr', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'student_login',
            identifier: cleanIdentifier,
            password: cleanPassword,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success || !data.session?.access_token) {
          throw new Error(data.error || 'Invalid Intern ID / Email or Password.');
        }

        const { error: sessionErr } = await supabase.auth.setSession({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });
        if (sessionErr) throw sessionErr;

        navigate('/student/dashboard');
        return;
      }

      // Growth Partner Sign In via Supabase Auth
      const { data, error: authErr } = await supabase.auth.signInWithPassword({
        email: cleanIdentifier,
        password: cleanPassword,
      });

      if (authErr) {
        throw new Error(authErr.message || 'Invalid email or password.');
      }

      // Guard: Do not allow Admin accounts to sign in through Team Portal
      const adminEmail = (import.meta.env.VITE_ADMIN_EMAIL || '').toLowerCase();
      const signedEmail = (data?.user?.email || '').toLowerCase();
      if (signedEmail === 'ceo@dakhedusolutions.in' || (adminEmail && signedEmail === adminEmail)) {
        await supabase.auth.signOut();
        throw new Error('This portal is for Growth Partners & Interns only.');
      }

      setPartnerUser(data.user);
    } catch (err) {
      setError(err.message || 'Sign in failed. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    resetMessages();

    if (!fullName.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (!email.trim()) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setLoading(true);
    try {
      const { data, error: signUpErr } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/workspace`,
          data: {
            full_name: fullName.trim(),
            phone: phone.trim(),
            role: 'growth_partner',
          },
        },
      });

      if (signUpErr) throw signUpErr;

      if (data?.session?.user) {
        setPartnerUser(data.session.user);
      } else {
        setSuccessMsg('Account created! Please check your email inbox to verify your account, then sign in.');
        setMode('signin');
        setPassword('');
      }
    } catch (err) {
      setError(err.message || 'Registration failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    resetMessages();
    if (!email.trim()) {
      setError('Please enter your registered email address.');
      return;
    }

    setLoading(true);
    try {
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/workspace`,
      });
      if (resetErr) throw resetErr;
      setSuccessMsg('Password reset link sent! Check your email inbox.');
    } catch (err) {
      setError(err.message || 'Failed to send reset link.');
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setPartnerUser(null);
    setPassword('');
    resetMessages();
  };

  const selectedAccount = ACCOUNT_TYPES.find((a) => a.value === accountType) || ACCOUNT_TYPES[0];

  return (
    <div className="min-h-screen bg-[#15131a] text-white flex flex-col items-center justify-center p-4 sm:p-6 lg:p-10 relative overflow-hidden">
      {/* Subtle Ambient Background Glows */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 -left-24 w-[420px] h-[420px] rounded-full bg-purple-700/20 blur-[130px]" />
        <div className="absolute -bottom-36 -right-24 w-[460px] h-[460px] rounded-full bg-violet-600/15 blur-[140px]" />
      </div>

      {/* Back to Home Link */}
      <div className="w-full max-w-[1040px] mb-4 relative z-10 flex items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-gray-400 hover:text-white transition-colors bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 px-3.5 py-2 rounded-full"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to DAKH Home
        </Link>
        <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-purple-300/80">
          <ShieldCheck className="w-4 h-4 text-purple-400" />
          Encrypted Workspace Access
        </span>
      </div>

      {/* Main Split-Screen Card */}
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.45, ease: 'easeOut' }}
        className="w-full max-w-[1040px] bg-[#211e27] border border-white/10 rounded-[28px] p-3 sm:p-4 shadow-[0_32px_90px_rgba(0,0,0,0.65)] relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-0"
      >
        {/* LEFT VISUAL PANEL */}
        <div className="lg:col-span-6 bg-gradient-to-b from-[#231442] via-[#1c1036] to-[#170c2e] border border-white/[0.08] rounded-[22px] p-7 sm:p-9 flex flex-col justify-between relative overflow-hidden min-h-[380px] lg:min-h-[600px]">
          {/* Soft corner highlight */}
          <div className="pointer-events-none absolute -top-24 -right-24 w-64 h-64 rounded-full bg-purple-500/20 blur-3xl" />

          {/* Brand Top */}
          <div className="relative z-10">
            <div className="flex items-center gap-3 mb-2">
              <img
                src="/dakh-logo.jpg"
                alt="DAKH Logo"
                className="w-9 h-9 rounded-xl object-cover border border-white/15 shadow-md"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
              <h1 className="text-2xl sm:text-[28px] font-extrabold text-white tracking-tight">
                DAKH Workspace
              </h1>
            </div>
            <p className="text-purple-200/75 text-sm font-medium tracking-wide">
              Learn. Build. Earn.
            </p>
          </div>

          {/* Center Team Photo */}
          <div className="relative z-10 my-7">
            <div className="rounded-2xl overflow-hidden border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.45)] aspect-[4/3] bg-[#2a1a4e]">
              <img
                src="/workspace-team.jpg"
                alt="DAKH Workspace Team Collaborating"
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          {/* Bottom Headline */}
          <div className="relative z-10">
            <h2 className="text-2xl sm:text-[30px] font-extrabold text-white leading-[1.18] tracking-tight">
              Together, we build a better future.
            </h2>
            <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-purple-200/80">
              <span className="px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/10">
                Growth Partners
              </span>
              <span className="px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/10">
                Intern Portal
              </span>
              <span className="px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/10">
                DAKH Ecosystem
              </span>
            </div>
          </div>
        </div>

        {/* RIGHT FORM PANEL */}
        <div className="lg:col-span-6 px-5 py-6 sm:px-10 sm:py-10 flex flex-col justify-center">
          {/* Top Badge */}
          <div className="mb-5">
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-purple-500/15 border border-purple-400/25 text-purple-300 text-[11px] font-bold uppercase tracking-[0.14em]">
              <Sparkles className="w-3.5 h-3.5" />
              Team Portal
            </span>
          </div>

          {/* Authenticated Growth Partner State */}
          {partnerUser ? (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-6"
            >
              <div>
                <h2 className="text-3xl font-extrabold text-white tracking-tight">
                  Welcome, {partnerUser.user_metadata?.full_name || 'Growth Partner'}!
                </h2>
                <p className="text-gray-400 text-sm mt-1.5">
                  Signed in as <span className="text-purple-300 font-semibold">{partnerUser.email}</span>
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
                <div className="flex items-center gap-2 text-emerald-400 text-xs font-bold uppercase tracking-wider">
                  <CheckCircle2 className="w-4 h-4" />
                  Growth Partner Session Active
                </div>
                <p className="text-sm text-gray-300 leading-relaxed">
                  Launch the DAKH Outreach &amp; Cold Calling Workspace to manage leads, track conversions, and collaborate with the team.
                </p>
                <a
                  href={COLD_CALLING_PORTAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 w-full inline-flex items-center justify-center gap-2 bg-gradient-to-r from-[#8b3dff] to-[#7c2ae8] hover:from-[#9a52ff] hover:to-[#8b3dff] text-white font-bold text-sm py-3.5 px-5 rounded-xl shadow-lg shadow-purple-600/30 transition-all"
                >
                  Open Growth Partner Workspace
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>

              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-2 text-xs font-semibold text-gray-400 hover:text-white transition-colors"
              >
                <LogOut className="w-4 h-4" />
                Sign out of workspace
              </button>
            </motion.div>
          ) : (
            <AnimatePresence mode="wait">
              {mode === 'signin' && (
                <motion.form
                  key="signin"
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={{ duration: 0.2 }}
                  onSubmit={handleSignIn}
                  className="space-y-5"
                >
                  <div>
                    <h2 className="text-3xl sm:text-[34px] font-extrabold text-white tracking-tight leading-tight">
                      Welcome back!
                    </h2>
                    <p className="text-gray-400 text-sm mt-1.5">
                      Sign in to your DAKH workspace.
                    </p>
                  </div>

                  {error && (
                    <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs sm:text-sm font-medium flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                      <span>{error}</span>
                    </div>
                  )}

                  {successMsg && (
                    <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs sm:text-sm font-medium flex items-start gap-2.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                      <span>{successMsg}</span>
                    </div>
                  )}

                  {/* Account Type Dropdown */}
                  <div className="relative">
                    <label className="block text-xs sm:text-sm font-semibold text-gray-300 mb-2">
                      Account type
                    </label>
                    <button
                      type="button"
                      onClick={() => setDropdownOpen((prev) => !prev)}
                      className="w-full flex items-center justify-between px-4 py-3.5 rounded-full bg-white/[0.04] hover:bg-white/[0.06] border border-white/15 focus:border-purple-400 focus:outline-none text-sm font-medium text-white transition-colors"
                    >
                      <span className="flex items-center gap-2.5">
                        <selectedAccount.icon className="w-4 h-4 text-purple-400" />
                        {selectedAccount.label}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${
                          dropdownOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {dropdownOpen && (
                      <div className="absolute left-0 right-0 mt-2 rounded-2xl bg-[#2a2633] border border-white/15 shadow-2xl overflow-hidden z-30">
                        {ACCOUNT_TYPES.map((option) => {
                          const Icon = option.icon;
                          const isSelected = option.value === accountType;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              onClick={() => {
                                setAccountType(option.value);
                                setDropdownOpen(false);
                                resetMessages();
                              }}
                              className={`w-full px-4 py-3 text-left flex items-center gap-3 transition-colors ${
                                isSelected
                                  ? 'bg-purple-600/25 text-white'
                                  : 'text-gray-300 hover:bg-white/[0.06]'
                              }`}
                            >
                              <div
                                className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                                  isSelected ? 'bg-purple-600 text-white' : 'bg-white/[0.06] text-purple-300'
                                }`}
                              >
                                <Icon className="w-4 h-4" />
                              </div>
                              <div>
                                <div className="text-sm font-semibold">{option.label}</div>
                                <div className="text-[11px] text-gray-400">{option.description}</div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Email / Intern ID */}
                  <div>
                    <label className="block text-xs sm:text-sm font-semibold text-gray-300 mb-2">
                      {accountType === 'intern' ? 'Email address or Intern ID' : 'Email address'}
                    </label>
                    <input
                      type={accountType === 'intern' ? 'text' : 'email'}
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={
                        accountType === 'intern'
                          ? 'Enter your email or Intern ID'
                          : 'Enter your email'
                      }
                      className="w-full px-4 py-3.5 rounded-full bg-white/[0.04] border border-white/15 focus:border-purple-400 focus:ring-2 focus:ring-purple-500/25 focus:outline-none text-sm text-white placeholder-gray-500 transition-all"
                    />
                  </div>

                  {/* Password */}
                  <div>
                    <label className="block text-xs sm:text-sm font-semibold text-gray-300 mb-2">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter password"
                        className="w-full pl-4 pr-11 py-3.5 rounded-full bg-white/[0.04] border border-white/15 focus:border-purple-400 focus:ring-2 focus:ring-purple-500/25 focus:outline-none text-sm text-white placeholder-gray-500 transition-all"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white transition-colors"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Forgot Password */}
                  <div className="flex justify-end -mt-1">
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-xs sm:text-sm font-medium text-gray-300 hover:text-purple-300 transition-colors"
                    >
                      Forgot password?
                    </button>
                  </div>

                  {/* Submit Button */}
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-6 rounded-xl bg-gradient-to-r from-[#8b3dff] to-[#7c2ae8] hover:from-[#9a52ff] hover:to-[#8b3dff] disabled:opacity-60 text-white font-bold text-sm sm:text-base shadow-lg shadow-purple-600/30 hover:shadow-purple-600/45 transition-all flex items-center justify-center gap-2"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Signing in...
                      </>
                    ) : (
                      'Sign In'
                    )}
                  </button>

                  {/* Divider & Register Prompt */}
                  <div className="pt-4 border-t border-white/10 text-center text-xs sm:text-sm text-gray-400">
                    {accountType === 'growth_partner' ? (
                      <>
                        New Growth Partner?{' '}
                        <button
                          type="button"
                          onClick={() => switchMode('register')}
                          className="text-white font-bold hover:text-purple-300 transition-colors"
                        >
                          Register Now
                        </button>
                      </>
                    ) : (
                      <>
                        New to DAKH Internships?{' '}
                        <Link
                          to="/apply-internship"
                          className="text-white font-bold hover:text-purple-300 transition-colors"
                        >
                          Apply Now
                        </Link>
                      </>
                    )}
                  </div>
                </motion.form>
              )}

              {mode === 'register' && (
                <motion.form
                  key="register"
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={{ duration: 0.2 }}
                  onSubmit={handleRegister}
                  className="space-y-4"
                >
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                      Become a Growth Partner
                    </h2>
                    <p className="text-gray-400 text-sm mt-1">
                      Create your DAKH Workspace account to get started.
                    </p>
                  </div>

                  {error && (
                    <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs sm:text-sm font-medium flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                      <span>{error}</span>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs sm:text-sm font-semibold text-gray-300 mb-1.5">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Enter your full name"
                      className="w-full px-4 py-3 rounded-full bg-white/[0.04] border border-white/15 focus:border-purple-400 focus:ring-2 focus:ring-purple-500/25 focus:outline-none text-sm text-white placeholder-gray-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs sm:text-sm font-semibold text-gray-300 mb-1.5">
                      Email address
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Enter your email"
                      className="w-full px-4 py-3 rounded-full bg-white/[0.04] border border-white/15 focus:border-purple-400 focus:ring-2 focus:ring-purple-500/25 focus:outline-none text-sm text-white placeholder-gray-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs sm:text-sm font-semibold text-gray-300 mb-1.5">
                      Phone / WhatsApp Number
                    </label>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="e.g. 9876543210"
                      className="w-full px-4 py-3 rounded-full bg-white/[0.04] border border-white/15 focus:border-purple-400 focus:ring-2 focus:ring-purple-500/25 focus:outline-none text-sm text-white placeholder-gray-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs sm:text-sm font-semibold text-gray-300 mb-1.5">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Create a strong password (min 6 chars)"
                        className="w-full pl-4 pr-11 py-3 rounded-full bg-white/[0.04] border border-white/15 focus:border-purple-400 focus:ring-2 focus:ring-purple-500/25 focus:outline-none text-sm text-white placeholder-gray-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-6 rounded-xl bg-gradient-to-r from-[#8b3dff] to-[#7c2ae8] hover:from-[#9a52ff] hover:to-[#8b3dff] disabled:opacity-60 text-white font-bold text-sm sm:text-base shadow-lg shadow-purple-600/30 transition-all flex items-center justify-center gap-2"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Creating Account...
                      </>
                    ) : (
                      'Register Now'
                    )}
                  </button>

                  <div className="pt-3 border-t border-white/10 text-center text-xs sm:text-sm text-gray-400">
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('signin')}
                      className="text-white font-bold hover:text-purple-300 transition-colors"
                    >
                      Sign In
                    </button>
                  </div>
                </motion.form>
              )}

              {mode === 'forgot' && (
                <motion.form
                  key="forgot"
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={{ duration: 0.2 }}
                  onSubmit={handleForgotPassword}
                  className="space-y-5"
                >
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                      Reset your password
                    </h2>
                    <p className="text-gray-400 text-sm mt-1.5">
                      Enter your email address and we&apos;ll send you a reset link.
                    </p>
                  </div>

                  {error && (
                    <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs sm:text-sm font-medium flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                      <span>{error}</span>
                    </div>
                  )}

                  {successMsg && (
                    <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs sm:text-sm font-medium flex items-start gap-2.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                      <span>{successMsg}</span>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs sm:text-sm font-semibold text-gray-300 mb-2">
                      Registered email address
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Enter your email"
                      className="w-full px-4 py-3.5 rounded-full bg-white/[0.04] border border-white/15 focus:border-purple-400 focus:ring-2 focus:ring-purple-500/25 focus:outline-none text-sm text-white placeholder-gray-500"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-6 rounded-xl bg-gradient-to-r from-[#8b3dff] to-[#7c2ae8] hover:from-[#9a52ff] hover:to-[#8b3dff] disabled:opacity-60 text-white font-bold text-sm sm:text-base shadow-lg shadow-purple-600/30 transition-all flex items-center justify-center gap-2"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Sending link...
                      </>
                    ) : (
                      'Send Reset Link'
                    )}
                  </button>

                  <div className="pt-4 border-t border-white/10 text-center text-xs sm:text-sm text-gray-400">
                    Remember your password?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('signin')}
                      className="text-white font-bold hover:text-purple-300 transition-colors"
                    >
                      Back to Sign In
                    </button>
                  </div>
                </motion.form>
              )}
            </AnimatePresence>
          )}
        </div>
      </motion.div>
    </div>
  );
};

export default WorkspaceLogin;
