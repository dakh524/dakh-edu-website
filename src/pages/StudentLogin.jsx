import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { useNavigate } from 'react-router-dom';
import { Lock, Mail, ArrowRight, Loader2, GraduationCap, Sparkles } from 'lucide-react';
import { motion } from 'framer-motion';
import PageTransition from '../components/PageTransition';

const StudentLogin = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [isResetMode, setIsResetMode] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [isRecoverySetPassword, setIsRecoverySetPassword] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.hash.includes('type=recovery') ||
      window.location.search.includes('type=recovery')
    );
  });
  const [newRecoveryPassword, setNewRecoveryPassword] = useState('');
  const [confirmRecoveryPassword, setConfirmRecoveryPassword] = useState('');
  const [recoveryUpdated, setRecoveryUpdated] = useState(false);
  const navigate = useNavigate();

  // Listen for Supabase Auth session (Password Recovery link vs active JWT)
  useEffect(() => {
    const hashHasRecovery =
      typeof window !== 'undefined' &&
      (window.location.hash.includes('type=recovery') ||
        window.location.search.includes('type=recovery'));

    const { data: authListener } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsRecoverySetPassword(true);
      }
    });

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user && !hashHasRecovery) {
        supabase.from('students')
          .select('status, end_date')
          .eq('auth_id', session.user.id)
          .single()
          .then(({ data: studentData, error: studentError }) => {
            if (!studentError && studentData && studentData.status !== 'Suspended') {
              const expired = studentData.end_date && new Date() > new Date(studentData.end_date);
              if (!expired) {
                navigate('/student/dashboard');
              }
            }
          });
      }
    });

    return () => {
      authListener?.subscription?.unsubscribe();
    };
  }, [navigate]);

  const handleCompleteRecoveryPassword = async (e) => {
    e.preventDefault();
    setError(null);
    if (newRecoveryPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (newRecoveryPassword !== confirmRecoveryPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const { error: updErr } = await supabase.auth.updateUser({ password: newRecoveryPassword });
      if (updErr) throw updErr;
      setRecoveryUpdated(true);
      setNewRecoveryPassword('');
      setConfirmRecoveryPassword('');
      setTimeout(() => {
        navigate('/student/dashboard');
      }, 1200);
    } catch (err) {
      setError(err.message || 'Unable to set new password. Please request a fresh link.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordReset = async (e) => {
    e.preventDefault();
    if (!email) {
      setError("Please enter your registered email address.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/student/login`
      });
      if (resetErr) throw resetErr;
      setResetSent(true);
    } catch (err) {
      setError(err.message || "Failed to send password reset link.");
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const inputVal = (email || '').trim();
    const cleanPassword = (password || '').trim();

    try {
      // Authenticate strictly via secure server-side endpoint (supports Intern ID or Email,
      // auto-migrates legacy accounts to Supabase Auth JWT, and eliminates direct DB password access)
      const res = await fetch('/api/submit-payment-utr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'student_login',
          identifier: inputVal,
          password: cleanPassword
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.session?.access_token) {
        throw new Error(data.error || 'Invalid Login ID / Email or Password. Please check your credentials.');
      }

      const { error: setSessErr } = await supabase.auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token
      });

      if (setSessErr) {
        throw new Error(setSessErr.message || 'Unable to establish secure session.');
      }

      localStorage.removeItem('student_session');
      navigate('/student/dashboard');
    } catch (err) {
      setError(err.message || 'Failed to login. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageTransition>
      <div className="min-h-[100dvh] flex flex-col md:flex-row bg-white font-sans overflow-hidden">
        
        {/* Left Side: Login Form */}
        <div className="w-full md:w-1/2 flex items-center justify-center p-8 md:p-12 lg:p-24 relative z-10 pt-24 md:pt-0">
          <div className="w-full max-w-md">
            
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="mb-10 text-center md:text-left"
            >
              <div className="w-16 h-16 bg-purple-50 text-purple-600 rounded-2xl flex items-center justify-center mb-6 shadow-sm mx-auto md:mx-0 border border-purple-100">
                <GraduationCap className="w-8 h-8" />
              </div>
              <h1 className="text-4xl font-black text-slate-900 mb-3 tracking-tight">Welcome Back</h1>
              <p className="text-slate-500 font-medium">Please enter your credentials to access your learning modules.</p>
            </motion.div>

            {error && (
              <motion.div 
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="bg-red-50 border border-red-200 text-red-600 p-4 rounded-xl mb-6 text-sm font-bold flex items-center gap-2 shadow-sm"
              >
                <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse"></div>
                {error}
              </motion.div>
            )}

            {isRecoverySetPassword ? (
              <motion.form
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                onSubmit={handleCompleteRecoveryPassword}
                className="space-y-5"
              >
                {recoveryUpdated ? (
                  <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-bold text-center">
                    Password updated successfully! Redirecting to your Student Dashboard...
                  </div>
                ) : (
                  <>
                    <div className="p-3.5 rounded-2xl bg-purple-50 border border-purple-200 text-purple-900 text-xs font-semibold">
                      Set your own private password below. It will work on both the DAKH website and the DAKH Intern Android app.
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 ml-1">New Password</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={newRecoveryPassword}
                        onChange={(e) => setNewRecoveryPassword(e.target.value)}
                        className="w-full bg-slate-50 border-2 border-slate-100 text-slate-900 font-medium rounded-2xl px-4 py-4 focus:outline-none focus:ring-4 focus:ring-purple-500/10 focus:border-purple-500 transition-all"
                        placeholder="Minimum 8 characters"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 ml-1">Confirm New Password</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={confirmRecoveryPassword}
                        onChange={(e) => setConfirmRecoveryPassword(e.target.value)}
                        className="w-full bg-slate-50 border-2 border-slate-100 text-slate-900 font-medium rounded-2xl px-4 py-4 focus:outline-none focus:ring-4 focus:ring-purple-500/10 focus:border-purple-500 transition-all"
                        placeholder="Re-enter new password"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full flex items-center justify-center gap-2 py-4 rounded-2xl bg-gradient-to-r from-purple-700 to-indigo-600 text-white font-black text-base shadow-lg hover:shadow-xl transition-all cursor-pointer disabled:opacity-50"
                    >
                      {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Save Password & Sign In'}
                    </button>
                  </>
                )}
              </motion.form>
            ) : isResetMode ? (
              <motion.form
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                onSubmit={handlePasswordReset}
                className="space-y-5"
              >
                {resetSent ? (
                  <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-semibold space-y-3">
                    <div>Password setup/reset link sent to <strong>{email}</strong>. Please check your inbox (and spam folder).</div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsResetMode(false);
                        setResetSent(false);
                      }}
                      className="text-xs font-extrabold text-purple-700 hover:underline cursor-pointer"
                    >
                      ← Back to Login
                    </button>
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 ml-1">Registered Email Address</label>
                      <div className="relative group">
                        <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-purple-500 transition-colors" />
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          className="w-full bg-slate-50 border-2 border-slate-100 text-slate-900 font-medium rounded-2xl pl-12 pr-4 py-4 focus:outline-none focus:ring-4 focus:ring-purple-500/10 focus:border-purple-500 transition-all"
                          placeholder="student@example.com"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full flex items-center justify-center gap-2 py-4 rounded-2xl bg-gradient-to-r from-purple-700 to-indigo-600 text-white font-black text-base shadow-lg hover:shadow-xl transition-all cursor-pointer disabled:opacity-50"
                    >
                      {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Send Password Setup Link'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsResetMode(false);
                        setError(null);
                      }}
                      className="w-full text-center text-xs font-bold text-slate-500 hover:text-purple-700 cursor-pointer"
                    >
                      ← Back to Sign In
                    </button>
                  </>
                )}
              </motion.form>
            ) : (
            <motion.form 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.1 }}
              onSubmit={handleLogin} 
              className="space-y-6"
            >
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 ml-1">Login ID or Email Address</label>
                <div className="relative group">
                  <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-purple-500 transition-colors" />
                  <input
                    type="text"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full bg-slate-50 border-2 border-slate-100 text-slate-900 font-medium rounded-2xl pl-12 pr-4 py-4 focus:outline-none focus:ring-4 focus:ring-purple-500/10 focus:border-purple-500 transition-all hover:border-slate-200"
                    placeholder="Intern ID (e.g. DES/INT/...) or Email"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 ml-1">Password</label>
                <div className="relative group">
                  <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-purple-500 transition-colors" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full bg-slate-50 border-2 border-slate-100 text-slate-900 font-medium rounded-2xl pl-12 pr-4 py-4 focus:outline-none focus:ring-4 focus:ring-purple-500/10 focus:border-purple-500 transition-all hover:border-slate-200"
                    placeholder="••••••••"
                  />
                </div>
              </div>

              <div className="flex justify-end -mt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsResetMode(true);
                    setError(null);
                  }}
                  className="text-xs font-bold text-purple-700 hover:underline cursor-pointer"
                >
                  Forgot / Set Password?
                </button>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white font-black py-4 px-4 rounded-2xl transition-all shadow-lg shadow-purple-500/25 flex items-center justify-center gap-2 group disabled:opacity-70 disabled:cursor-not-allowed hover:-translate-y-1"
                >
                  {loading ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <>
                      Login to Portal
                      <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
                    </>
                  )}
                </button>
              </div>
            </motion.form>
            )}

            <div className="mt-8 text-center md:text-left">
              <a href="/internship" className="text-sm font-bold text-slate-400 hover:text-purple-600 transition-colors flex items-center justify-center md:justify-start gap-1">
                <ArrowRight className="w-4 h-4 rotate-180" /> Back to Website
              </a>
            </div>

          </div>
        </div>

        {/* Right Side: Graphic & Branding */}
        <div className="hidden md:flex md:w-1/2 bg-slate-50 relative items-center justify-center p-12 overflow-hidden">
          {/* Decorative Elements */}
          <div className="absolute top-0 right-0 w-96 h-96 bg-gradient-to-br from-purple-200 to-fuchsia-200 rounded-full mix-blend-multiply filter blur-3xl opacity-50 animate-blob"></div>
          <div className="absolute bottom-0 left-0 w-96 h-96 bg-gradient-to-tr from-indigo-200 to-blue-200 rounded-full mix-blend-multiply filter blur-3xl opacity-50 animate-blob animation-delay-2000"></div>
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-gradient-to-r from-pink-200 to-purple-200 rounded-full mix-blend-multiply filter blur-3xl opacity-50 animate-blob animation-delay-4000"></div>
          
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.2 }}
            className="relative z-10 max-w-lg bg-white/60 backdrop-blur-2xl border border-white p-12 rounded-[3rem] shadow-2xl"
          >
            <div className="w-16 h-16 bg-white rounded-2xl flex items-center justify-center mb-8 shadow-sm text-purple-600">
              <Sparkles className="w-8 h-8" />
            </div>
            <h2 className="text-3xl lg:text-4xl font-black text-slate-900 mb-6 leading-tight">
              Master your skills with our <span className="text-transparent bg-clip-text bg-gradient-to-r from-purple-600 to-indigo-600">expert-led</span> modules.
            </h2>
            <p className="text-lg text-slate-600 font-medium leading-relaxed mb-8">
              Access curated video lessons, challenging assignments, and earn your certificate upon successful completion of your final project.
            </p>

            <div className="flex items-center gap-4">
              <div className="flex -space-x-3">
                <div className="w-10 h-10 rounded-full border-2 border-white bg-slate-200"></div>
                <div className="w-10 h-10 rounded-full border-2 border-white bg-slate-300"></div>
                <div className="w-10 h-10 rounded-full border-2 border-white bg-slate-400"></div>
              </div>
              <p className="text-sm font-bold text-slate-700">Join 500+ successful interns</p>
            </div>
          </motion.div>

        </div>

      </div>
    </PageTransition>
  );
};

export default StudentLogin;
