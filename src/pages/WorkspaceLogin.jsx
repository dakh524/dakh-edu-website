import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  LogOut,
  Users,
  GraduationCap,
} from 'lucide-react';
import { supabase } from '../lib/supabase';

const COLD_CALLING_PORTAL_URL = 'https://cold-calling-p6i61xt3q-dakh524s-projects.vercel.app/login';

const ROLES = [
  {
    value: 'growth_partner',
    label: 'Growth Partner',
    icon: Users,
  },
  {
    value: 'intern',
    label: 'Intern',
    icon: GraduationCap,
  },
];

const WorkspaceLogin = () => {
  const navigate = useNavigate();

  const [mode, setMode] = useState('signin'); // 'signin' | 'register' | 'forgot'
  const [accountType, setAccountType] = useState('growth_partner');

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

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user && session.user.user_metadata?.role === 'growth_partner') {
        setPartnerUser(session.user);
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
          throw new Error(data.error || 'Invalid Intern ID, email, or password.');
        }

        const { error: sessionErr } = await supabase.auth.setSession({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });
        if (sessionErr) throw sessionErr;

        navigate('/student/dashboard');
        return;
      }

      const { data, error: authErr } = await supabase.auth.signInWithPassword({
        email: cleanIdentifier,
        password: cleanPassword,
      });

      if (authErr) {
        throw new Error(authErr.message || 'Invalid email or password.');
      }

      // Guard: Admin accounts are strictly separated from Team Portal
      const adminEmail = (import.meta.env.VITE_ADMIN_EMAIL || '').toLowerCase();
      const signedEmail = (data?.user?.email || '').toLowerCase();
      if (signedEmail === 'ceo@dakhedusolutions.in' || (adminEmail && signedEmail === adminEmail)) {
        await supabase.auth.signOut();
        throw new Error('This workspace is for Growth Partners and Interns only.');
      }

      setPartnerUser(data.user);
    } catch (err) {
      setError(err.message || 'Sign in failed. Check your credentials and try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    resetMessages();

    if (!fullName.trim()) {
      setError('Enter your full name to continue.');
      return;
    }
    if (!email.trim()) {
      setError('Enter a valid email address.');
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
        setSuccessMsg('Account created. Check your email inbox to confirm your address, then sign in.');
        setMode('signin');
        setPassword('');
      }
    } catch (err) {
      setError(err.message || 'Unable to create account. Try again.');
    } finally {
      setLoading(false);
    }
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
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/workspace`,
      });
      if (resetErr) throw resetErr;
      setSuccessMsg('Reset link sent. Check your email inbox.');
    } catch (err) {
      setError(err.message || 'Could not send reset link.');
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

  const inputClass =
    'w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 placeholder-slate-400 text-sm font-medium focus:bg-white focus:border-purple-600 focus:ring-4 focus:ring-purple-600/10 focus:outline-none transition-all';

  return (
    <div className="min-h-[100dvh] w-full bg-white grid grid-cols-1 lg:grid-cols-12">
      {/* LEFT EDITORIAL PHOTO PANEL */}
      <aside className="relative lg:col-span-6 xl:col-span-7 min-h-[260px] lg:min-h-[100dvh] bg-[#1a0b2e] overflow-hidden flex flex-col justify-between p-6 sm:p-10 lg:p-12">
        {/* Full-Bleed Authentic Team Photograph */}
        <img
          src="/workspace-team.jpg"
          alt="DAKH Workspace team collaborating"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />

        {/* Disciplined Editorial Scrim for Crisp Text Legibility */}
        <div className="absolute inset-0 bg-gradient-to-t from-[#160828]/95 via-[#160828]/45 to-[#160828]/55" />

        {/* Top Brand Identity */}
        <div className="relative z-10 flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-3 group">
            <img
              src="/dakh-logo.jpg"
              alt="DAKH Edu Solutions"
              className="w-10 h-10 rounded-xl object-cover ring-1 ring-white/25 shadow-sm"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
            <div>
              <span className="block text-white font-extrabold text-lg tracking-tight leading-none">
                DAKH Workspace
              </span>
              <span className="block text-purple-200/85 text-xs font-medium mt-1">
                Learn. Build. Earn.
              </span>
            </div>
          </Link>
        </div>

        {/* Bottom Editorial Statement */}
        <div className="relative z-10 max-w-lg mt-12 lg:mt-0">
          <h1 className="text-2xl sm:text-4xl lg:text-[42px] font-extrabold text-white tracking-tight leading-[1.12]">
            Together, we build a better future.
          </h1>
          <p className="text-slate-200/90 text-sm sm:text-base mt-3 leading-relaxed max-w-md">
            One workspace for DAKH Growth Partners and Interns to collaborate, track progress, and deliver real impact.
          </p>
        </div>
      </aside>

      {/* RIGHT AUTHENTICATION PANEL */}
      <main className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between px-6 py-8 sm:px-12 lg:px-14 xl:px-16 bg-white">
        {/* Top Navigation Row */}
        <div className="flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-slate-900 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Home
          </Link>
          <span className="text-xs font-semibold text-slate-400">
            Team Portal
          </span>
        </div>

        {/* Centered Form Area */}
        <div className="w-full max-w-[400px] mx-auto my-auto py-8">
          {partnerUser ? (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              className="space-y-6"
            >
              <div>
                <div className="inline-flex items-center gap-2 text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full text-xs font-bold mb-4">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Signed in as Growth Partner
                </div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                  Welcome, {partnerUser.user_metadata?.full_name || 'Partner'}
                </h2>
                <p className="text-slate-500 text-sm mt-1.5">
                  {partnerUser.email}
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
                <p className="text-sm text-slate-600 leading-relaxed">
                  Open the DAKH Outreach &amp; Cold Calling Workspace to manage leads, update follow-ups, and track conversions.
                </p>
                <a
                  href={COLD_CALLING_PORTAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 bg-purple-700 hover:bg-purple-800 text-white font-bold text-sm py-3.5 px-5 rounded-xl shadow-sm transition-colors"
                >
                  Open Growth Partner Workspace
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>

              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Sign out
              </button>
            </motion.div>
          ) : (
            <AnimatePresence mode="wait">
              {mode === 'signin' && (
                <motion.form
                  key="signin"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  onSubmit={handleSignIn}
                  className="space-y-5"
                >
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                      Welcome back
                    </h2>
                    <p className="text-slate-500 text-sm mt-1.5">
                      Sign in to your DAKH workspace to continue.
                    </p>
                  </div>

                  {/* Clean 2-Option Segmented Role Switcher (No Admin Login) */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-2">
                      Account type
                    </label>
                    <div
                      className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 border border-slate-200/80"
                      role="tablist"
                      aria-label="Account type"
                    >
                      {ROLES.map((role) => {
                        const Icon = role.icon;
                        const active = accountType === role.value;
                        return (
                          <button
                            key={role.value}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => {
                              setAccountType(role.value);
                              resetMessages();
                            }}
                            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                              active
                                ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            <Icon className={`w-4 h-4 ${active ? 'text-purple-700' : 'text-slate-400'}`} />
                            {role.label}
                          </button>
                        );
                      })}
                    </div>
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
                    <label htmlFor="ws-email" className="block text-xs font-bold text-slate-700 mb-1.5">
                      {accountType === 'intern' ? 'Email address or Intern ID' : 'Email address'}
                    </label>
                    <input
                      id="ws-email"
                      type={accountType === 'intern' ? 'text' : 'email'}
                      required
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={
                        accountType === 'intern'
                          ? 'name@example.com or DES/INT/...'
                          : 'name@example.com'
                      }
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="ws-password" className="block text-xs font-bold text-slate-700">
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
                      <input
                        id="ws-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className={`${inputClass} pr-11`}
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

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-5 rounded-xl bg-purple-700 hover:bg-purple-800 active:bg-purple-900 disabled:opacity-60 text-white font-bold text-sm shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Signing in...
                      </>
                    ) : (
                      'Sign in'
                    )}
                  </button>

                  <div className="pt-4 border-t border-slate-100 text-center text-sm text-slate-500">
                    {accountType === 'growth_partner' ? (
                      <>
                        New Growth Partner?{' '}
                        <button
                          type="button"
                          onClick={() => switchMode('register')}
                          className="text-purple-700 font-bold hover:text-purple-900 transition-colors cursor-pointer"
                        >
                          Register now
                        </button>
                      </>
                    ) : (
                      <>
                        New to DAKH Internships?{' '}
                        <Link
                          to="/apply-internship"
                          className="text-purple-700 font-bold hover:text-purple-900 transition-colors"
                        >
                          Apply now
                        </Link>
                      </>
                    )}
                  </div>
                </motion.form>
              )}

              {mode === 'register' && (
                <motion.form
                  key="register"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  onSubmit={handleRegister}
                  className="space-y-4"
                >
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                      Create partner account
                    </h2>
                    <p className="text-slate-500 text-sm mt-1">
                      Register as a DAKH Growth Partner to access the workspace.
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
                      Full name
                    </label>
                    <input
                      id="reg-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Your full name"
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="reg-email" className="block text-xs font-bold text-slate-700 mb-1.5">
                      Email address
                    </label>
                    <input
                      id="reg-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="reg-phone" className="block text-xs font-bold text-slate-700 mb-1.5">
                      Phone / WhatsApp number
                    </label>
                    <input
                      id="reg-phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="10-digit mobile number"
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="reg-pass" className="block text-xs font-bold text-slate-700 mb-1.5">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="reg-pass"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="At least 6 characters"
                        className={`${inputClass} pr-11`}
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

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-5 rounded-xl bg-purple-700 hover:bg-purple-800 disabled:opacity-60 text-white font-bold text-sm shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Creating account...
                      </>
                    ) : (
                      'Create partner account'
                    )}
                  </button>

                  <div className="pt-3 border-t border-slate-100 text-center text-sm text-slate-500">
                    Already registered?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('signin')}
                      className="text-purple-700 font-bold hover:text-purple-900 transition-colors cursor-pointer"
                    >
                      Sign in
                    </button>
                  </div>
                </motion.form>
              )}

              {mode === 'forgot' && (
                <motion.form
                  key="forgot"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  onSubmit={handleForgotPassword}
                  className="space-y-5"
                >
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                      Reset password
                    </h2>
                    <p className="text-slate-500 text-sm mt-1.5">
                      Enter your registered email and we&apos;ll send you a password reset link.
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
                    <input
                      id="reset-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      className={inputClass}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-5 rounded-xl bg-purple-700 hover:bg-purple-800 disabled:opacity-60 text-white font-bold text-sm shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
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

                  <div className="pt-4 border-t border-slate-100 text-center text-sm text-slate-500">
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
          )}
        </div>

        {/* Minimal Footer */}
        <div className="text-center text-xs text-slate-400">
          © {new Date().getFullYear()} DAKH Edu Solutions
        </div>
      </main>
    </div>
  );
};

export default WorkspaceLogin;
