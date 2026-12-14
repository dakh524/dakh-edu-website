import { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  User,
  HelpCircle,
  LogOut,
  Copy,
  Check,
  Share2,
  Wallet,
  Users,
  Award,
  TrendingUp,
  Clock,
  ArrowDownToLine,
  Download,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Menu,
  Megaphone,
  Trophy,
  FilePlus2,
  ShieldCheck,
  PhoneCall,
  KeyRound,
  Eye,
  EyeOff
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  buildDailyRotatingLeaderboard,
  buildTodaysOverallReferralSeries
} from '../utils/leaderboardShowcase';
import WorkspaceSalesHub from '../components/WorkspaceSalesHub';
import WorkspacePartnerHandbook from '../components/WorkspacePartnerHandbook';
import GrowthAchievementsSection from '../components/GrowthAchievementsSection';

const SUPPORT_WHATSAPP = '918778317180';
const SUPPORT_DISPLAY = '+91 8778317180';
const SITE_ORIGIN = 'https://www.dakhedusolutions.in';

const formatINR = (val) => `₹${Number(val || 0).toLocaleString('en-IN')}`;

const WorkspaceHome = () => {
  const navigate = useNavigate();
  const [navSection, setNavSection] = useState('hub'); // 'hub' | 'sales' | 'profile' | 'support'
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [dashboard, setDashboard] = useState(null);
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');

  // Leaderboard window (shows daily-rotating Top 3)
  const [boardWindow, setBoardWindow] = useState('monthly'); // 'weekly' | 'monthly' | 'all_time'

  // Withdrawal form
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawUpi, setWithdrawUpi] = useState('');
  const [submittingWithdraw, setSubmittingWithdraw] = useState(false);

  // Missing referral claim form
  const [showClaimForm, setShowClaimForm] = useState(false);
  const [claimEmail, setClaimEmail] = useState('');
  const [claimPhone, setClaimPhone] = useState('');
  const [claimNote, setClaimNote] = useState('');
  const [submittingClaim, setSubmittingClaim] = useState(false);

  // Career progression / promotion request form
  const [promoStatement, setPromoStatement] = useState('');
  const [submittingPromo, setSubmittingPromo] = useState(false);

  // Profile form
  const [profileForm, setProfileForm] = useState({ fullName: '', college: '', phone: '', upiId: '' });
  const [savingProfile, setSavingProfile] = useState(false);

  // Change Password form (used both for mandatory temporary password prompt & My Profile)
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    setPasswordError('');
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Passwords do not match.');
      return;
    }

    setSavingPassword(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/submit-payment-utr', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({
          action: 'growth_hub_change_password',
          newPassword
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update password.');
      }

      setNewPassword('');
      setConfirmPassword('');
      setDashboard((prev) =>
        prev
          ? {
              ...prev,
              profile: {
                ...(prev.profile || {}),
                mustChangePassword: false
              }
            }
          : prev
      );
      showToast('Password updated successfully!');
    } catch (err) {
      setPasswordError(err.message || 'Unable to update password.');
    } finally {
      setSavingPassword(false);
    }
  };

  const showToast = (msg, isError = false) => {
    setToast({ msg, isError });
    setTimeout(() => setToast(null), 4000);
  };

  const copyText = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      showToast('Copy failed. Please copy manually.', true);
    }
  };

  const fetchDashboard = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      navigate('/workspace', { replace: true });
      return;
    }

    try {
      const res = await fetch('/api/submit-payment-utr', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ action: 'growth_hub_dashboard' })
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403 || data.authorized === false) {
        if (data.code === 'ADMIN_NOT_ALLOWED') {
          navigate('/workspace/admin', { replace: true });
          return;
        }
        await supabase.auth.signOut();
        navigate('/workspace', { replace: true });
        return;
      }
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Unable to load Growth Hub.');
      }

      setDashboard(data);
      setWithdrawUpi((prev) => prev || data.profile?.upiId || '');
      setProfileForm({
        fullName: data.profile?.fullName || '',
        college: data.profile?.college || '',
        phone: data.profile?.phone || '',
        upiId: data.profile?.upiId || ''
      });
      setError(null);
    } catch (err) {
      setError(err.message || 'Failed to load workspace data.');
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!cancelled) await fetchDashboard();
    })();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') navigate('/workspace', { replace: true });
    });
    return () => {
      cancelled = true;
      subscription?.unsubscribe();
    };
  }, [fetchDashboard, navigate]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate('/workspace', { replace: true });
  };

  const handleWithdrawSubmit = async (e) => {
    e.preventDefault();
    setSubmittingWithdraw(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/submit-payment-utr', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({
          action: 'growth_hub_withdraw',
          amount: Number(withdrawAmount),
          upiId: withdrawUpi.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Withdrawal request failed.');
      showToast(data.message || 'Withdrawal requested.');
      setWithdrawAmount('');
      await fetchDashboard();
    } catch (err) {
      showToast(err.message || 'Withdrawal failed.', true);
    } finally {
      setSubmittingWithdraw(false);
    }
  };

  const handleClaimSubmit = async (e) => {
    e.preventDefault();
    setSubmittingClaim(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/submit-payment-utr', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({
          action: 'growth_hub_claim',
          studentEmail: claimEmail.trim(),
          studentPhone: claimPhone.trim(),
          proofNote: claimNote.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Claim submission failed.');
      showToast(data.message || 'Claim submitted for admin verification.');
      setClaimEmail('');
      setClaimPhone('');
      setClaimNote('');
      setShowClaimForm(false);
      await fetchDashboard();
    } catch (err) {
      showToast(err.message || 'Claim failed.', true);
    } finally {
      setSubmittingClaim(false);
    }
  };

  const handlePromotionRequest = async (e) => {
    e.preventDefault();
    setSubmittingPromo(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/submit-payment-utr', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({
          action: 'growth_hub_promotion_request',
          statement: promoStatement.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Promotion request failed.');
      showToast(data.message || 'Promotion request submitted for Admin review.');
      setPromoStatement('');
      await fetchDashboard();
    } catch (err) {
      showToast(err.message || 'Promotion request failed.', true);
    } finally {
      setSubmittingPromo(false);
    }
  };

  const handleExportManagerReport = () => {
    const teams = dashboard?.managerOverview?.assignedPartners || [];
    const header = ['Partner Name', 'Code', 'Status', 'Associates', 'Direct Verified', 'Team Verified', 'Total Verified', 'Pending'];
    const lines = [
      header.join(','),
      ...teams.map((t) =>
        [
          `"${(t.fullName || '').replace(/"/g, '""')}"`,
          `"${t.partnerCode || ''}"`,
          `"${t.status || ''}"`,
          t.associatesCount || 0,
          t.directVerified || 0,
          t.teamVerified || 0,
          t.totalVerified || 0,
          t.pendingReferrals || 0
        ].join(',')
      )
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `DAKH_Growth_Manager_Report_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleProfileSave = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/submit-payment-utr', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({
          action: 'growth_hub_profile_update',
          ...profileForm
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Profile update failed.');
      showToast('Profile saved.');
      await fetchDashboard();
    } catch (err) {
      showToast(err.message || 'Update failed.', true);
    } finally {
      setSavingProfile(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-purple-700" />
        <span className="text-sm font-semibold">Loading DAKH Growth Hub...</span>
      </div>
    );
  }

  const profile = dashboard?.profile || {};
  const wallet = dashboard?.wallet || {};
  const metrics = dashboard?.metrics || {};
  const isPartner = profile.role === 'growth_partner';
  const isAssociate = profile.role === 'growth_associate';
  const isManager = profile.role === 'growth_manager';
  const roleDisplayName = isManager
    ? 'Growth Manager'
    : isAssociate
      ? 'Growth Associate'
      : 'Growth Partner';
  const referralCode = profile.partnerCode || profile.referralCode || 'DKGP';
  const referralLink = `${SITE_ORIGIN}/apply-internship?ref=${encodeURIComponent(referralCode)}`;
  const teamInviteCode = isPartner ? profile.teamInviteCode || '' : '';
  const teamInviteLink = teamInviteCode
    ? `${SITE_ORIGIN}/workspace?invite=${encodeURIComponent(teamInviteCode)}`
    : '';

  const whatsappPromoMessages = [
    {
      title: 'Internship Opportunity Pitch (₹399)',
      body: `🚀 INTERNSHIP OPPORTUNITY – DAKH EDU SOLUTIONS\nKickstart your career with our online internship programme at just ₹399!\n\n🎯 Available Domains:\n• Web Development\n• Full Stack Development\n• Generative AI\n• AWS Cloud Foundations\n• PCB Design\n• Vibe Coding\n\n🎓 Internship Benefits:\n✅ Hands-on project experience\n✅ Mentor guidance and support\n✅ Internship offer letter\n✅ Verified completion certificate\n✅ Industry-relevant skills\n✅ Flexible online learning\n\n💰 Registration Fee: ₹399 Only\n🔗 Register Now:\n${SITE_ORIGIN}/apply-internship?plan=Internship%20Program&price=399&ref=${encodeURIComponent(referralCode)}\nReferral Code: ${referralCode}\n\n📞 For enquiries: +91 8778317180\n\nDon't just learn technology. Build with it!\nDAKH EDU SOLUTIONS\nBuilding a Better Nation.`
    },
    {
      title: 'Growth Associate Recruitment Pitch',
      body: `Earn While You Learn with DAKH Edu Solutions!\n\nJoin our Business Growth Associate (BGA) programme and develop your communication, marketing, sales and leadership skills while earning through verified referrals and business opportunities.\n- Free registration\n- Remote opportunities across India\n- Flexible working hours\n- Performance-based earnings and weekly payouts\n- Achievement certificates and milestone rewards\n- Career growth and promotion opportunities\n- ₹2–4 LPA career opportunity upon meeting eligibility criteria and successful selection\n\nStart your professional journey with DAKH Edu Solutions today!\n\nRegister Now: ${isPartner && teamInviteLink ? teamInviteLink : 'https://www.dakhedusolutions.in/workspace'}${isPartner && teamInviteCode ? `\nTeam Invite Code: ${teamInviteCode}` : ''}`
    },
    {
      title: 'Student Internship Pitch',
      body: `Build real projects with DAKH Edu Solutions Online Internship (₹399 only) — includes hands-on tasks, mentor review, and a verified completion certificate.\n\nApply here: ${referralLink}\nReferral Code: ${referralCode}`
    },
    {
      title: 'College Group Short Post',
      body: `Looking for a verified internship for college credits? Join DAKH Edu Solutions (Web Dev, AI/ML, Python, Cloud & more) for just ₹399.\n\nRegister: ${referralLink}\nUse Code: ${referralCode}`
    }
  ];

  const activeLeaderboard = buildDailyRotatingLeaderboard(
    boardWindow,
    dashboard?.leaderboard?.[boardWindow] || []
  );
  const visibleLeaderboard = activeLeaderboard.slice(0, 3);

  // Blend real-time referrals recorded today (IST) into Today's Overall Partner Referrals graph
  const todayIST = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  const realTodayRefs = (dashboard?.referrals || []).filter((r) => {
    if (!r?.createdAt) return false;
    const refDay = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date(r.createdAt));
    return refDay === todayIST;
  });
  const realTodayDirect = realTodayRefs.filter((r) => r.referralType === 'direct').length;
  const realTodayTeam = realTodayRefs.filter((r) => r.referralType === 'team').length;
  const todaysReferralGraph = buildTodaysOverallReferralSeries(realTodayDirect, realTodayTeam);

  const sidebarMarkup = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200/90">
      <div className="h-16 px-5 flex items-center gap-2.5 border-b border-slate-100">
        <Link to="/" className="inline-flex items-center gap-2.5">
          <img src="/dakh-navbar-logo.png" alt="DAKH Logo" className="w-8 h-8 object-contain" />
          <div className="leading-tight">
            <span className="block font-black text-slate-950 text-base tracking-tight">DAKH</span>
            <span className="block text-[11px] font-bold text-purple-700">
              {roleDisplayName}
            </span>
          </div>
        </Link>
      </div>

      {/* Sidebar Navigation: Growth Hub, Sales Hub, My Profile, Help & Support, Sign Out */}
      <nav className="flex-1 p-3.5 space-y-1">
        <button
          type="button"
          onClick={() => {
            setNavSection('hub');
            setMobileNavOpen(false);
          }}
          className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold transition-colors cursor-pointer ${
            navSection === 'hub'
              ? 'bg-purple-50 text-purple-800 border border-purple-200/70'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          Growth Hub
        </button>

        <button
          type="button"
          onClick={() => {
            setNavSection('sales');
            setMobileNavOpen(false);
          }}
          className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold transition-colors cursor-pointer ${
            navSection === 'sales'
              ? 'bg-purple-50 text-purple-800 border border-purple-200/70'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <PhoneCall className="w-4 h-4" />
          Sales Hub
        </button>

        <button
          type="button"
          onClick={() => {
            setNavSection('profile');
            setMobileNavOpen(false);
          }}
          className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold transition-colors cursor-pointer ${
            navSection === 'profile'
              ? 'bg-purple-50 text-purple-800 border border-purple-200/70'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <User className="w-4 h-4" />
          My Profile
        </button>

        <button
          type="button"
          onClick={() => {
            setNavSection('support');
            setMobileNavOpen(false);
          }}
          className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold transition-colors cursor-pointer ${
            navSection === 'support'
              ? 'bg-purple-50 text-purple-800 border border-purple-200/70'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <HelpCircle className="w-4 h-4" />
          Help &amp; Support
        </button>
      </nav>

      <div className="p-3.5 border-t border-slate-100">
        <button
          type="button"
          onClick={handleSignOut}
          className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold text-slate-600 hover:bg-rose-50 hover:text-rose-700 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-[100dvh] bg-[#f8fafc] text-slate-900 flex">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-[100dvh]">
        {sidebarMarkup}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 max-w-[80vw] h-full shadow-2xl">
            {sidebarMarkup}
          </div>
          <div
            className="flex-1 bg-slate-950/40"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Main Scrollable Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile Top Bar */}
        <header className="lg:hidden h-14 px-4 bg-white border-b border-slate-200 flex items-center justify-between sticky top-0 z-30">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="p-2 rounded-lg text-slate-600 hover:bg-slate-100"
            aria-label="Open menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="font-black text-slate-950 text-sm">
            {navSection === 'sales'
              ? 'DAKH Sales Hub'
              : navSection === 'profile'
                ? 'My Profile'
                : navSection === 'support'
                  ? 'Help & Support'
                  : 'DAKH Growth Hub'}
          </span>
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-purple-50 text-purple-700">
            {referralCode}
          </span>
        </header>

        {/* Floating Toast */}
        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-lg border text-sm font-semibold flex items-center gap-2 ${
              toast.isError
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-slate-900 border-slate-800 text-white'
            }`}
          >
            {toast.isError ? <AlertCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
            <span>{toast.msg}</span>
          </div>
        )}

        <main className="w-full max-w-[1220px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-8">
          {error && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {dashboard?.migrationRequired && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm font-medium">
              Growth Hub database tables are awaiting one-time SQL setup by the administrator. Your partner profile and referral code are active; live ledger metrics will populate automatically once the migration runs.
            </div>
          )}

          {/* ================= GROWTH HUB (SINGLE SCROLLABLE PAGE) ================= */}
          {navSection === 'hub' && (
            <>
              {/* 1. Welcome Header & Quick Actions */}
              <section className="bg-white rounded-2xl border border-slate-200/90 p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h1 className="text-2xl sm:text-[26px] font-extrabold text-slate-950 tracking-tight">
                      Welcome, {profile.fullName}
                    </h1>
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Verified {roleDisplayName}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-500 mt-1.5">
                    <span>
                      ID: <strong className="font-mono text-slate-900">{referralCode}</strong>
                    </span>
                    {isAssociate && dashboard?.currentPartner && (
                      <span>
                        Growth Partner:{' '}
                        <strong className="text-slate-900">
                          {dashboard.currentPartner.fullName} ({dashboard.currentPartner.partnerCode})
                        </strong>
                      </span>
                    )}
                    <span>
                      {isManager ? (
                        <strong className="text-slate-900">Team Leadership &amp; Performance Oversight</strong>
                      ) : (
                        <>
                          Commission:{' '}
                          <strong className="text-slate-900">
                            {isPartner ? '₹100 Direct • ₹30 Team' : '₹70 per verified ₹399 referral'}
                          </strong>
                        </>
                      )}
                    </span>
                  </div>
                </div>

                {/* Quick Actions */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => copyText('refLink', referralLink)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    {copiedKey === 'refLink' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === 'refLink' ? 'Link Copied' : 'Copy Referral Link'}
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText('refCode', referralCode)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition-colors cursor-pointer"
                  >
                    {copiedKey === 'refCode' ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
                    {copiedKey === 'refCode' ? 'Code Copied' : `Code: ${referralCode}`}
                  </button>
                  {isPartner && teamInviteLink && (
                    <a
                      href="#associates-section"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold transition-colors"
                    >
                      <Users className="w-3.5 h-3.5 text-purple-700" />
                      Invite Associate
                    </a>
                  )}
                  <a
                    href="#wallet-section"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold transition-colors"
                  >
                    <Wallet className="w-3.5 h-3.5 text-purple-700" />
                    Withdraw
                  </a>
                </div>
              </section>

              {/* 1.5 GROWTH MANAGER OVERSIGHT SECTION (Growth Manager Role ONLY) */}
              {isManager && dashboard?.managerOverview && (
                <section className="space-y-6">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                    <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                      <div className="text-xs font-semibold text-slate-500">Assigned Growth Partners</div>
                      <div className="text-2xl font-black text-slate-950 mt-2">
                        {dashboard.managerOverview.totalAssignedPartners}
                      </div>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                      <div className="text-xs font-semibold text-slate-500">Associates Under Teams</div>
                      <div className="text-2xl font-black text-slate-950 mt-2">
                        {dashboard.managerOverview.totalAssociatesUnderTeams}
                      </div>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                      <div className="text-xs font-semibold text-slate-500">Verified Team Registrations</div>
                      <div className="text-2xl font-black text-emerald-700 mt-2">
                        {dashboard.managerOverview.totalVerifiedRegistrations}
                      </div>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                      <div className="text-xs font-semibold text-slate-500">Pending Follow-Ups</div>
                      <div className="text-2xl font-black text-amber-700 mt-2">
                        {dashboard.managerOverview.totalPendingRegistrations}
                      </div>
                    </div>
                  </div>

                  {/* Assigned Teams Table + Export */}
                  <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-extrabold text-slate-950">Assigned Growth Partner Teams</h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Monitor team-wise performance and guide assigned partners. Approvals, commissions, and payouts remain exclusively Admin-controlled.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleExportManagerReport}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-purple-800 text-white text-xs font-bold shrink-0 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export Growth Report (CSV)
                      </button>
                    </div>
                    <div className="p-6">
                      {(dashboard.managerOverview.assignedPartners || []).length === 0 ? (
                        <p className="text-xs text-slate-500 text-center py-6">
                          No Growth Partners have been assigned to your team yet. DAKH Admin can assign partner teams from the Admin Dashboard.
                        </p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs sm:text-sm">
                            <thead>
                              <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500">
                                <th className="py-2 pr-4">Rank</th>
                                <th className="py-2 pr-4">Growth Partner</th>
                                <th className="py-2 pr-4 text-right">Associates</th>
                                <th className="py-2 pr-4 text-right">Direct</th>
                                <th className="py-2 pr-4 text-right">Team</th>
                                <th className="py-2 pr-4 text-right">Verified Total</th>
                                <th className="py-2 text-right">Pending</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {(dashboard.managerOverview.teamLeaderboard || []).map((t) => (
                                <tr key={t.id}>
                                  <td className="py-2.5 pr-4 font-black text-slate-900">#{t.rank}</td>
                                  <td className="py-2.5 pr-4">
                                    <div className="font-bold text-slate-900">{t.fullName}</div>
                                    <div className="text-[11px] text-slate-500 font-mono">{t.partnerCode}</div>
                                  </td>
                                  <td className="py-2.5 pr-4 text-right text-slate-700">{t.associatesCount}</td>
                                  <td className="py-2.5 pr-4 text-right text-slate-700">{t.directVerified}</td>
                                  <td className="py-2.5 pr-4 text-right text-slate-700">{t.teamVerified}</td>
                                  <td className="py-2.5 pr-4 text-right font-extrabold text-purple-800">{t.totalVerified}</td>
                                  <td className="py-2.5 text-right text-amber-700 font-semibold">{t.pendingReferrals}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Pending Recommendations */}
                  {(dashboard.managerOverview.pendingRecommendations || []).length > 0 && (
                    <div className="bg-white rounded-2xl border border-slate-200/90 p-6 space-y-3">
                      <h3 className="text-sm font-extrabold text-slate-950">Coaching &amp; Leadership Recommendations</h3>
                      <div className="space-y-2">
                        {dashboard.managerOverview.pendingRecommendations.map((rec) => (
                          <div key={rec.partnerId} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs flex items-center justify-between gap-3">
                            <div>
                              <span className="font-bold text-slate-900">{rec.partnerName}</span>
                              <span className="ml-2 font-mono text-slate-500">{rec.partnerCode}</span>
                              <p className="text-slate-600 mt-0.5">{rec.recommendation}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* 2. KPI Summary Cards (100% Real Ledger/DB Records) */}
              <section className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                  <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                    <span>Available Balance</span>
                    <Wallet className="w-4 h-4 text-purple-700" />
                  </div>
                  <div className="text-2xl font-black text-slate-950 mt-2">{formatINR(wallet.availableBalance)}</div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {wallet.reservedWithdrawalAmount > 0
                      ? `${formatINR(wallet.reservedWithdrawalAmount)} reserved`
                      : 'Ready for weekly UPI payout'}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                  <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                    <span>Lifetime Earnings</span>
                    <TrendingUp className="w-4 h-4 text-emerald-600" />
                  </div>
                  <div className="text-2xl font-black text-slate-950 mt-2">{formatINR(wallet.lifetimeEarnings)}</div>
                  <div className="text-[11px] text-slate-500 mt-1">Net verified commissions</div>
                </div>

                {isPartner ? (
                  <>
                    <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                      <div className="text-xs font-semibold text-slate-500">Direct Referral Earnings</div>
                      <div className="text-2xl font-black text-slate-950 mt-2">{formatINR(wallet.directEarnings)}</div>
                      <div className="text-[11px] text-slate-500 mt-1">₹100 per verified ₹399 student</div>
                    </div>

                    <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                      <div className="text-xs font-semibold text-slate-500">Team Referral Earnings</div>
                      <div className="text-2xl font-black text-slate-950 mt-2">{formatINR(wallet.teamEarnings)}</div>
                      <div className="text-[11px] text-slate-500 mt-1">₹30 per verified associate referral</div>
                    </div>
                  </>
                ) : (
                  <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                    <div className="text-xs font-semibold text-slate-500">Associate Earnings</div>
                    <div className="text-2xl font-black text-slate-950 mt-2">{formatINR(wallet.associateEarnings)}</div>
                    <div className="text-[11px] text-slate-500 mt-1">₹70 per verified ₹399 referral</div>
                  </div>
                )}

                <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                  <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                    <span>Successful Referrals</span>
                    <Award className="w-4 h-4 text-purple-700" />
                  </div>
                  <div className="text-2xl font-black text-slate-950 mt-2">{metrics.successfulReferrals || 0}</div>
                  <div className="text-[11px] text-slate-500 mt-1">Payment verified &amp; credited</div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                  <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                    <span>Pending Referrals</span>
                    <Clock className="w-4 h-4 text-amber-600" />
                  </div>
                  <div className="text-2xl font-black text-slate-950 mt-2">{metrics.pendingReferrals || 0}</div>
                  <div className="text-[11px] text-slate-500 mt-1">Awaiting payment approval</div>
                </div>

                {isPartner && (
                  <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                    <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                      <span>Growth Associates</span>
                      <Users className="w-4 h-4 text-purple-700" />
                    </div>
                    <div className="text-2xl font-black text-slate-950 mt-2">{metrics.totalAssociates || 0}</div>
                    <div className="text-[11px] text-slate-500 mt-1">Single-level team members</div>
                  </div>
                )}

                <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                  <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                    <span>Total Withdrawn</span>
                    <ArrowDownToLine className="w-4 h-4 text-slate-500" />
                  </div>
                  <div className="text-2xl font-black text-slate-950 mt-2">{formatINR(wallet.totalWithdrawn)}</div>
                  <div className="text-[11px] text-slate-500 mt-1">Completed UPI payouts</div>
                </div>
              </section>

              {/* 2B. Your Achievements (Certificate of Achievement + Milestone Roadmap) */}
              {(isAssociate || isPartner) && (
                <GrowthAchievementsSection
                  profile={profile}
                  achievement={dashboard?.achievement}
                  verifiedReferralsFallback={metrics.successfulReferrals || 0}
                  onRetry={fetchDashboard}
                />
              )}

              {/* 3. Active Campaigns */}
              <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
                      <Megaphone className="w-4 h-4 text-purple-700" />
                      Active Campaigns
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Share your personal link for active DAKH programs. Commissions are credited automatically after payment verification.
                    </p>
                  </div>
                </div>
                <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(dashboard?.campaigns || []).map((c) => (
                    <div
                      key={c.id}
                      className="p-5 rounded-xl border border-slate-200/90 bg-slate-50/60 flex flex-col justify-between gap-4"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-extrabold text-slate-900 text-sm sm:text-base">{c.name}</h3>
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                            {c.status}
                          </span>
                        </div>
                        {c.description && (
                          <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{c.description}</p>
                        )}
                        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                          <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                            <div className="text-[10px] font-semibold text-slate-500">Program Fee</div>
                            <div className="text-sm font-black text-slate-900">{formatINR(c.program_fee)}</div>
                          </div>
                          {isPartner ? (
                            <>
                              <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                                <div className="text-[10px] font-semibold text-slate-500">Direct</div>
                                <div className="text-sm font-black text-purple-700">{formatINR(c.direct_commission)}</div>
                              </div>
                              <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                                <div className="text-[10px] font-semibold text-slate-500">Associate</div>
                                <div className="text-sm font-black text-slate-800">{formatINR(c.associate_commission)}</div>
                              </div>
                              <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                                <div className="text-[10px] font-semibold text-slate-500">Team Bonus</div>
                                <div className="text-sm font-black text-emerald-700">{formatINR(c.team_commission)}</div>
                              </div>
                            </>
                          ) : (
                            <div className="p-2 rounded-lg bg-white border border-slate-200/80 col-span-2">
                              <div className="text-[10px] font-semibold text-slate-500">Your Commission</div>
                              <div className="text-sm font-black text-purple-700">{formatINR(c.associate_commission)}</div>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-2 border-t border-slate-200/70">
                        <button
                          type="button"
                          onClick={() => copyText(`camp-${c.id}`, referralLink)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-900 hover:bg-purple-800 text-white text-xs font-bold transition-colors cursor-pointer"
                        >
                          {copiedKey === `camp-${c.id}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedKey === `camp-${c.id}` ? 'Copied Link' : 'Copy Referral Link'}
                        </button>
                        <a
                          href={`https://wa.me/?text=${encodeURIComponent(`Join ${c.name} (${formatINR(c.program_fee)}) at DAKH Edu Solutions!\nApply: ${referralLink}\nReferral Code: ${referralCode}`)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          WhatsApp
                        </a>
                      </div>
                    </div>
                  ))}

                  {/* Today's Overall Growth Partner Referrals Graph Card */}
                  {(() => {
                    const { points, totalToday, directToday, teamToday, maxVal } = todaysReferralGraph;
                    const W = 420;
                    const H = 135;
                    const padX = 24;
                    const padY = 18;
                    const innerW = W - padX * 2;
                    const innerH = H - padY * 2;
                    const coords = points.map((pt, i) => ({
                      ...pt,
                      x: padX + (i / Math.max(1, points.length - 1)) * innerW,
                      y: padY + innerH - (pt.count / (maxVal * 1.15)) * innerH
                    }));
                    const linePath = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
                    const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(H - padY).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(H - padY).toFixed(1)} Z`;

                    return (
                      <div className="p-5 rounded-xl border border-slate-200/90 bg-slate-50/60 flex flex-col justify-between gap-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h3 className="font-extrabold text-slate-900 text-sm sm:text-base">
                              Today&apos;s Overall Partner Referrals
                            </h3>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              Network-wide verified referral momentum across DAKH partners
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 text-[10px] font-bold">
                              Today • IST
                            </span>
                            <div className="text-xl font-black text-slate-950 mt-0.5">{totalToday}</div>
                          </div>
                        </div>

                        <div className="bg-white rounded-xl border border-slate-200/80 p-3">
                          <svg
                            viewBox={`0 0 ${W} ${H}`}
                            className="w-full h-32 overflow-visible"
                            role="img"
                            aria-label="Today's overall Growth Partner referrals chart"
                          >
                            <defs>
                              <linearGradient id="dakhRefArea" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#6d28d9" stopOpacity="0.22" />
                                <stop offset="100%" stopColor="#6d28d9" stopOpacity="0.01" />
                              </linearGradient>
                            </defs>

                            {[0.25, 0.5, 0.75, 1].map((t) => {
                              const gy = padY + innerH * (1 - t);
                              return (
                                <line
                                  key={t}
                                  x1={padX}
                                  y1={gy}
                                  x2={W - padX}
                                  y2={gy}
                                  stroke="#e2e8f0"
                                  strokeDasharray="3 3"
                                  strokeWidth="1"
                                />
                              );
                            })}

                            <path d={areaPath} fill="url(#dakhRefArea)" />
                            <path
                              d={linePath}
                              fill="none"
                              stroke="#6d28d9"
                              strokeWidth="2.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />

                            {coords.map((pt) => (
                              <g key={pt.label}>
                                <circle cx={pt.x} cy={pt.y} r="4" fill="#ffffff" stroke="#6d28d9" strokeWidth="2.2" />
                                <text
                                  x={pt.x}
                                  y={pt.y - 8}
                                  textAnchor="middle"
                                  fontSize="9.5"
                                  fontWeight="700"
                                  fill="#334155"
                                >
                                  {pt.count}
                                </text>
                                <text
                                  x={pt.x}
                                  y={H - 2}
                                  textAnchor="middle"
                                  fontSize="9"
                                  fontWeight="600"
                                  fill="#64748b"
                                >
                                  {pt.label}
                                </text>
                              </g>
                            ))}
                          </svg>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="px-3 py-2 rounded-lg bg-white border border-slate-200/80 flex items-center justify-between">
                            <span className="text-slate-500 font-semibold">Direct</span>
                            <span className="font-extrabold text-purple-800">{directToday}</span>
                          </div>
                          <div className="px-3 py-2 rounded-lg bg-white border border-slate-200/80 flex items-center justify-between">
                            <span className="text-slate-500 font-semibold">Team</span>
                            <span className="font-extrabold text-emerald-700">{teamToday}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </section>

              {/* 4. My Growth Associates (Growth Partner ONLY) */}
              {isPartner && (
                <section id="associates-section" className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
                        <Users className="w-4 h-4 text-purple-700" />
                        My Growth Associates
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Single-level team: your approved associates earn ₹70 and you earn ₹30 on every verified ₹399 referral. No recruitment bonus.
                      </p>
                    </div>
                    {teamInviteLink && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => copyText('teamLink', teamInviteLink)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 text-xs font-bold cursor-pointer"
                        >
                          {copiedKey === 'teamLink' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedKey === 'teamLink' ? 'Invite Copied' : `Invite Code: ${teamInviteCode}`}
                        </button>
                        <a
                          href={`https://wa.me/?text=${encodeURIComponent(`Join my DAKH Growth Associate team and earn ₹70 on every verified ₹399 internship referral.\nRegister here: ${teamInviteLink}\nTeam Code: ${teamInviteCode}`)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          Invite
                        </a>
                      </div>
                    )}
                  </div>

                  <div className="p-6">
                    {(dashboard?.associates || []).length === 0 ? (
                      <div className="py-8 text-center text-slate-500">
                        <Users className="w-7 h-7 text-slate-300 mx-auto mb-2" />
                        <p className="text-sm font-bold text-slate-700">No Growth Associates yet</p>
                        <p className="text-xs text-slate-500 mt-1">
                          Share your Team Invite Link ({teamInviteCode}) so associates can register and get admin-approved under your team.
                        </p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs sm:text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500">
                              <th className="py-2.5 pr-4">Associate</th>
                              <th className="py-2.5 pr-4">Code</th>
                              <th className="py-2.5 pr-4">Status</th>
                              <th className="py-2.5 pr-4 text-right">Verified</th>
                              <th className="py-2.5 pr-4 text-right">Pending</th>
                              <th className="py-2.5 text-right">Your ₹30 Team Earnings</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {dashboard.associates.map((a) => (
                              <tr key={a.id} className="hover:bg-slate-50/70">
                                <td className="py-3 pr-4">
                                  <div className="font-bold text-slate-900">{a.fullName}</div>
                                  <div className="text-[11px] text-slate-500">{a.college}</div>
                                </td>
                                <td className="py-3 pr-4 font-mono text-xs font-semibold text-slate-700">
                                  {a.partnerCode || '—'}
                                </td>
                                <td className="py-3 pr-4">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                      a.status === 'Approved'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : a.status === 'Pending'
                                          ? 'bg-amber-100 text-amber-800'
                                          : 'bg-slate-100 text-slate-600'
                                    }`}
                                  >
                                    {a.status}
                                  </span>
                                </td>
                                <td className="py-3 pr-4 text-right font-bold text-slate-900">{a.verifiedReferrals}</td>
                                <td className="py-3 pr-4 text-right text-slate-600">{a.pendingReferrals}</td>
                                <td className="py-3 text-right font-extrabold text-emerald-700">
                                  {formatINR(a.partnerTeamEarnings)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* 5. Referral Tracking & 24-Hour Missing Referral Claim */}
              <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-950">Referral Activity</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Live attribution from referral links and manual referral codes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowClaimForm((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition-colors cursor-pointer shrink-0"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    {showClaimForm ? 'Cancel Claim' : 'Submit 24h Missing Referral Claim'}
                  </button>
                </div>

                {showClaimForm && (
                  <form onSubmit={handleClaimSubmit} className="p-6 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-3">
                    <input
                      type="email"
                      required
                      value={claimEmail}
                      onChange={(e) => setClaimEmail(e.target.value)}
                      placeholder="Student registered email"
                      className="px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm"
                    />
                    <input
                      type="tel"
                      value={claimPhone}
                      onChange={(e) => setClaimPhone(e.target.value)}
                      placeholder="Student phone (optional)"
                      className="px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={claimNote}
                        onChange={(e) => setClaimNote(e.target.value)}
                        placeholder="Short note (optional)"
                        className="flex-1 px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm"
                      />
                      <button
                        type="submit"
                        disabled={submittingClaim}
                        className="px-4 py-2.5 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {submittingClaim ? 'Sending...' : 'Submit'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="p-6">
                  {(dashboard?.referrals || []).length === 0 ? (
                    <div className="py-8 text-center text-slate-500">
                      <p className="text-sm font-bold text-slate-700">No tracked referrals yet</p>
                      <p className="text-xs text-slate-500 mt-1">
                        Share your referral link ({referralCode}) to start earning verified commissions.
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs sm:text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500">
                            <th className="py-2.5 pr-4">Student</th>
                            <th className="py-2.5 pr-4">Domain</th>
                            <th className="py-2.5 pr-4">Type</th>
                            <th className="py-2.5 pr-4">Status</th>
                            <th className="py-2.5 text-right">Commission</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {dashboard.referrals.map((r) => (
                            <tr key={r.id} className="hover:bg-slate-50/70">
                              <td className="py-3 pr-4 font-bold text-slate-900">{r.studentName}</td>
                              <td className="py-3 pr-4 text-slate-600">{r.domain}</td>
                              <td className="py-3 pr-4 capitalize text-slate-600">{r.referralType}</td>
                              <td className="py-3 pr-4">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                    r.status === 'Credited'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : r.status === 'Pending'
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'bg-rose-100 text-rose-800'
                                  }`}
                                >
                                  {r.status}
                                </span>
                              </td>
                              <td className="py-3 text-right font-extrabold text-slate-900">
                                {r.status === 'Credited' ? formatINR(r.commissionEarned) : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>

              {/* 6. Unified Wallet, Withdrawals & Immutable Ledger */}
              <section id="wallet-section" className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Withdrawal Request Form */}
                <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 p-6 space-y-4">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-950">Request UPI Withdrawal</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Minimum ₹100 • Weekly manual UPI payouts • Funds are reserved on request and returned if rejected.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-600">Available to Withdraw</span>
                    <span className="text-lg font-black text-slate-950">{formatINR(wallet.availableBalance)}</span>
                  </div>

                  <form onSubmit={handleWithdrawSubmit} className="space-y-3.5">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Amount (INR)</label>
                      <input
                        type="number"
                        min="100"
                        max={wallet.availableBalance || 100}
                        step="1"
                        required
                        value={withdrawAmount}
                        onChange={(e) => setWithdrawAmount(e.target.value)}
                        placeholder="Min ₹100"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-semibold focus:bg-white focus:border-purple-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">UPI ID</label>
                      <input
                        type="text"
                        required
                        value={withdrawUpi}
                        onChange={(e) => setWithdrawUpi(e.target.value)}
                        placeholder="yourname@okaxis"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:bg-white focus:border-purple-600 focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submittingWithdraw || (wallet.availableBalance || 0) < 100}
                      className="w-full py-3 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 text-white text-sm font-bold transition-colors cursor-pointer"
                    >
                      {submittingWithdraw ? 'Submitting...' : 'Request Withdrawal'}
                    </button>
                  </form>
                </div>

                {/* Withdrawal & Ledger History */}
                <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 p-6 space-y-5">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-950">Payouts &amp; Ledger History</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Immutable ledger of every commission credit, reversal, reservation, and UPI payout.
                    </p>
                  </div>

                  {(dashboard?.withdrawals || []).length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold text-slate-500">Payment &amp; Withdrawal History</h3>
                      <div className="space-y-2">
                        {dashboard.withdrawals.slice(0, 10).map((w) => (
                          <div
                            key={w.id}
                            className="p-3 rounded-xl border border-slate-200/80 bg-slate-50/70 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900">
                                {formatINR(w.amount)} • {w.paymentMethod || 'UPI'} ({w.upi_id})
                              </div>
                              <div className="text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span>
                                  {new Date(w.paymentDate || w.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
                                </span>
                                {w.upi_reference && <span className="font-mono">• Ref: {w.upi_reference}</span>}
                                {w.proofUrl && (
                                  <a
                                    href={w.proofUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-purple-700 font-bold hover:underline inline-flex items-center gap-0.5"
                                  >
                                    Proof <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                            </div>
                            <span
                              className={`px-2.5 py-0.5 rounded-full font-bold shrink-0 ${
                                w.status === 'Paid'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : w.status === 'Pending'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {w.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-slate-500">Transaction Ledger</h3>
                    {(dashboard?.transactions || []).length === 0 ? (
                      <p className="text-xs text-slate-500 py-4 text-center">No ledger transactions yet.</p>
                    ) : (
                      <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-xl">
                        {dashboard.transactions.slice(0, 20).map((tx) => {
                          const amt = Number(tx.amount || 0);
                          return (
                            <div key={tx.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-800 truncate">{tx.note || tx.entry_type}</div>
                                <div className="text-[11px] text-slate-400">
                                  {new Date(tx.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                                </div>
                              </div>
                              <span
                                className={`font-extrabold shrink-0 ${
                                  amt > 0 ? 'text-emerald-700' : amt < 0 ? 'text-rose-700' : 'text-slate-600'
                                }`}
                              >
                                {amt > 0 ? `+${formatINR(amt)}` : amt < 0 ? `-${formatINR(Math.abs(amt))}` : 'Settled'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </section>

              {/* 7. Marketing Kit (Reusing Existing Website Assets) */}
              <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100">
                  <h2 className="text-base font-extrabold text-slate-950">Marketing Kit</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Download official DAKH internship posters and copy ready-to-share WhatsApp messages with your personal code.
                  </p>
                </div>

                <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Posters */}
                  <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-4">
                    {[
                      { title: 'Internship Opportunity ₹399 Poster', src: '/internship-399-poster.jpg', file: 'DAKH_Internship_399_Poster.jpg' },
                      { title: 'Business Growth Associate (BGA) Poster', src: '/bga-earn-while-you-learn.jpg', file: 'DAKH_BGA_Earn_While_You_Learn_Poster.jpg' },
                      { title: 'Special Offer Internship Poster', src: '/special-offer-announcement.jpg', file: 'DAKH_Internship_Offer_Poster.jpg' },
                      { title: 'Internship Program Overview', src: '/internship-offer.png', file: 'DAKH_Internship_Overview.png' }
                    ].map((poster) => (
                      <div key={poster.src} className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
                        <a href={poster.src} target="_blank" rel="noopener noreferrer" className="block bg-white">
                          <img src={poster.src} alt={poster.title} className="w-full h-44 object-contain p-1.5" />
                        </a>
                        <div className="p-3 flex items-center justify-between gap-2 border-t border-slate-200/70">
                          <span className="text-xs font-bold text-slate-800 truncate">{poster.title}</span>
                          <a
                            href={poster.src}
                            download={poster.file}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-purple-800 text-white text-[11px] font-bold shrink-0"
                          >
                            <Download className="w-3 h-3" />
                            Download
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* WhatsApp Templates */}
                  <div className="lg:col-span-7 space-y-3">
                    {whatsappPromoMessages.map((tpl, idx) => (
                      <div key={tpl.title} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-900">{tpl.title}</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => copyText(`tpl-${idx}`, tpl.body)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-bold cursor-pointer"
                            >
                              {copiedKey === `tpl-${idx}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              {copiedKey === `tpl-${idx}` ? 'Copied' : 'Copy'}
                            </button>
                            <a
                              href={`https://wa.me/?text=${encodeURIComponent(tpl.body)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
                            >
                              <Share2 className="w-3 h-3" />
                              Share
                            </a>
                          </div>
                        </div>
                        <p className="text-xs text-slate-600 whitespace-pre-line leading-relaxed">{tpl.body}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              {/* 8. Privacy-Safe Partner Leaderboard (Visible to Associates, Partners & Managers) */}
              <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
                      <Trophy className="w-4 h-4 text-purple-700" />
                      Partner Leaderboard
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Verified referral rankings across DAKH Growth Partners (private earnings &amp; contact details are never exposed).
                    </p>
                  </div>
                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                    {[
                      { id: 'weekly', label: 'Weekly' },
                      { id: 'monthly', label: 'Monthly' },
                      { id: 'all_time', label: 'All-Time' }
                    ].map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => setBoardWindow(w.id)}
                        className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                          boardWindow === w.id ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {w.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-6">
                  {activeLeaderboard.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-6">
                      Rankings will appear here as verified referrals are credited.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs sm:text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500">
                            <th className="py-2 pr-4">Rank</th>
                            <th className="py-2 pr-4">Partner</th>
                            <th className="py-2 pr-4 text-right">Direct</th>
                            <th className="py-2 pr-4 text-right">Team</th>
                            <th className="py-2 text-right">Total Verified</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {visibleLeaderboard.map((row) => (
                            <tr
                              key={`${row.partnerCode}-${row.rank}`}
                              className={row.partnerCode === referralCode ? 'bg-purple-50/60' : ''}
                            >
                              <td className="py-3 pr-4 font-black text-slate-900">
                                <span
                                  className={`inline-flex items-center justify-center w-7 h-7 rounded-lg text-xs font-black ${
                                    row.rank === 1
                                      ? 'bg-amber-100 text-amber-800'
                                      : row.rank === 2
                                        ? 'bg-slate-200 text-slate-800'
                                        : 'bg-orange-100 text-orange-800'
                                  }`}
                                >
                                  #{row.rank}
                                </span>
                              </td>
                              <td className="py-3 pr-4">
                                <span className="font-bold text-slate-900">{row.displayName}</span>
                                <span className="ml-2 font-mono text-[11px] text-slate-500">{row.partnerCode}</span>
                              </td>
                              <td className="py-3 pr-4 text-right text-slate-700">{row.directReferrals}</td>
                              <td className="py-3 pr-4 text-right text-slate-700">{row.teamReferrals}</td>
                              <td className="py-3 text-right font-extrabold text-purple-800">{row.totalReferrals}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>

              {/* 9. Career Progression & Promotion Request (Associate -> Partner -> Manager) */}
              {!isManager && dashboard?.promotion?.eligibleTarget && (
                <section className="bg-white rounded-2xl border border-slate-200/90 p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-extrabold text-slate-950">
                        {isAssociate ? 'Start Your Own Team — Become a Growth Partner' : 'Career Progression — Growth Manager'}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {isAssociate
                          ? 'Demonstrate verified paid internship sales to request promotion to an independent Growth Partner with your own single-level team.'
                          : 'Demonstrate consistent verified sales, active associate management, and leadership to request promotion to Growth Manager.'}
                      </p>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-purple-50 border border-purple-200 text-purple-800 text-xs font-bold shrink-0">
                      {isAssociate ? 'Associate → Partner' : 'Partner → Manager'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                      <div className="text-slate-500 font-semibold">Your Verified Paid Referrals</div>
                      <div className="text-lg font-black text-slate-950 mt-0.5">
                        {metrics.successfulReferrals || 0}{' '}
                        <span className="text-xs font-semibold text-slate-500">
                          / {isAssociate
                            ? dashboard.promotion.settings?.min_referrals_for_partner ?? 5
                            : dashboard.promotion.settings?.min_referrals_for_manager ?? 25} target
                        </span>
                      </div>
                    </div>
                    {isPartner && (
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                        <div className="text-slate-500 font-semibold">Active Growth Associates</div>
                        <div className="text-lg font-black text-slate-950 mt-0.5">
                          {metrics.totalAssociates || 0}{' '}
                          <span className="text-xs font-semibold text-slate-500">
                            / {dashboard.promotion.settings?.min_active_associates_for_manager ?? 3} target
                          </span>
                        </div>
                      </div>
                    )}
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                      <div className="text-slate-500 font-semibold">Final Evaluation</div>
                      <div className="text-sm font-bold text-slate-900 mt-1">DAKH Admin Approval</div>
                    </div>
                  </div>

                  {dashboard.promotion.latestRequest?.status === 'Pending' ? (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm font-semibold">
                      Your promotion request to{' '}
                      <span className="capitalize">{dashboard.promotion.latestRequest.requested_role.replace('_', ' ')}</span>{' '}
                      is currently pending DAKH Admin evaluation.
                    </div>
                  ) : (
                    <form onSubmit={handlePromotionRequest} className="flex flex-col sm:flex-row gap-3">
                      <input
                        type="text"
                        value={promoStatement}
                        onChange={(e) => setPromoStatement(e.target.value)}
                        placeholder={
                          isAssociate
                            ? 'Share why you are ready to lead your own Growth Partner team (optional)'
                            : 'Summarize your sales consistency and team leadership experience (optional)'
                        }
                        className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-purple-600 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={submittingPromo}
                        className="px-5 py-2.5 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 text-white text-xs sm:text-sm font-bold cursor-pointer shrink-0"
                      >
                        {submittingPromo
                          ? 'Submitting...'
                          : isAssociate
                            ? 'Request Partner Promotion'
                            : 'Request Manager Promotion'}
                      </button>
                    </form>
                  )}
                </section>
              )}
            </>
          )}

          {/* ================= SALES HUB (DEDICATED TAB) ================= */}
          {navSection === 'sales' && (
            <WorkspaceSalesHub profile={profile} />
          )}

          {/* ================= MY PROFILE ================= */}
          {navSection === 'profile' && (
            <section className="max-w-2xl bg-white rounded-2xl border border-slate-200/90 p-6 sm:p-8 space-y-6">
              <div>
                <h1 className="text-2xl font-extrabold text-slate-950">My Profile</h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-1">
                  Manage your contact details and default UPI ID for weekly payouts.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500 block">Partner ID</span>
                  <span className="font-mono font-bold text-slate-900">{referralCode}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Registered Email</span>
                  <span className="font-bold text-slate-900">{profile.email}</span>
                </div>
              </div>

              <form onSubmit={handleProfileSave} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={profileForm.fullName}
                    onChange={(e) => setProfileForm((p) => ({ ...p, fullName: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-purple-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">College / Institution</label>
                  <input
                    type="text"
                    value={profileForm.college}
                    onChange={(e) => setProfileForm((p) => ({ ...p, college: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-purple-600 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Mobile Number</label>
                    <input
                      type="tel"
                      value={profileForm.phone}
                      onChange={(e) => setProfileForm((p) => ({ ...p, phone: e.target.value }))}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-purple-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Default UPI ID</label>
                    <input
                      type="text"
                      value={profileForm.upiId}
                      onChange={(e) => setProfileForm((p) => ({ ...p, upiId: e.target.value }))}
                      placeholder="yourname@okaxis"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-purple-600 focus:outline-none"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="px-6 py-3 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] text-white text-sm font-bold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {savingProfile ? 'Saving...' : 'Save Changes'}
                </button>
              </form>

              {/* Change Password Card inside My Profile */}
              <div className="pt-6 border-t border-slate-200 space-y-4">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-purple-700" />
                  <div>
                    <h2 className="text-base font-extrabold text-slate-950">Change Password</h2>
                    <p className="text-xs text-slate-500">
                      Set a new private password for your DAKH Workspace account (minimum 8 characters).
                    </p>
                  </div>
                </div>

                {passwordError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{passwordError}</span>
                  </div>
                )}

                <form onSubmit={handlePasswordChange} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">New Password</label>
                      <div className="relative">
                        <input
                          type={showNewPassword ? 'text' : 'password'}
                          required
                          minLength={8}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="At least 8 characters"
                          className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-purple-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPassword((v) => !v)}
                          aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Confirm New Password</label>
                      <input
                        type={showNewPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter new password"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-purple-600 focus:outline-none"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={savingPassword}
                    className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-purple-800 text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {savingPassword ? 'Updating...' : 'Update Password'}
                  </button>
                </form>
              </div>
            </section>
          )}

          {/* ================= HELP & SUPPORT (PARTNER HANDBOOK) ================= */}
          {navSection === 'support' && (
            <WorkspacePartnerHandbook
              profile={profile}
              referralCode={referralCode}
              promotionSettings={dashboard?.promotion?.settings || null}
              supportWhatsapp={SUPPORT_WHATSAPP}
              supportDisplay={SUPPORT_DISPLAY}
            />
          )}
        </main>
      </div>

      {/* Mandatory New Password Prompt when Admin set a Temporary Password */}
      {profile?.mustChangePassword && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="set-new-password-title"
        >
          <div className="bg-white rounded-2xl w-full max-w-md border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-gradient-to-r from-[#301B3D] to-[#57296D] text-white flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5 text-amber-300" />
              </div>
              <div>
                <h2 id="set-new-password-title" className="text-base font-extrabold">
                  Set Your New Password
                </h2>
                <p className="text-[11px] text-purple-200">
                  You signed in with a temporary password. Please create your own private password to continue.
                </p>
              </div>
            </div>

            <form onSubmit={handlePasswordChange} className="p-6 space-y-4">
              {passwordError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{passwordError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">New Password</label>
                <div className="relative">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-purple-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Confirm New Password</label>
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your new password"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-purple-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={savingPassword}
                className="w-full py-3 rounded-xl bg-[#57296D] hover:bg-[#301B3D] text-white text-sm font-extrabold cursor-pointer disabled:opacity-50 transition-colors"
              >
                {savingPassword ? 'Updating Password...' : 'Save New Password & Continue'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default WorkspaceHome;
