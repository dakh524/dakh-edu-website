import { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  LayoutDashboard,
  Handshake,
  PhoneCall,
  Settings,
  LogOut,
  Menu,
  ShieldCheck,
  Loader2,
  RefreshCw,
  Users,
  Wallet,
  Award,
  TrendingUp,
  Calendar,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  ExternalLink,
  Server
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import AdminGrowthPartners from '../components/AdminGrowthPartners';
import AdminPartnerDetail from '../components/AdminPartnerDetail';
import AdminSalesHub from '../components/AdminSalesHub';
import TeamEarningDiagram from '../components/TeamEarningDiagram';
import OrgHierarchyDiagram from '../components/OrgHierarchyDiagram';
import { adminGetSalesReports, SALES_HUB_WORKER_URL } from '../utils/salesHubClient';

const formatINR = (val) => `₹${Number(val || 0).toLocaleString('en-IN')}`;

const WorkspaceAdmin = () => {
  const navigate = useNavigate();
  const { partnerId } = useParams();
  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'growth' | 'sales' | 'settings'
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const effectiveTab = partnerId ? 'growth' : activeTab;

  const [authLoading, setAuthLoading] = useState(true);
  const [adminUser, setAdminUser] = useState(null);

  // Overview real metrics (Growth Hub + Sales Hub D1)
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [growthOverview, setGrowthOverview] = useState(null);
  const [salesReports, setSalesReports] = useState(null);
  const [overviewNotice, setOverviewNotice] = useState(null);

  // Settings form (reuses existing Growth Network eligibility settings API)
  const [settingsForm, setSettingsForm] = useState({
    minReferralsForPartner: 5,
    minReferralsForManager: 25,
    minActiveAssociatesForManager: 3,
    compensationLiveEnabled: true
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState(null);

  const loadOverviewData = useCallback(async (accessToken) => {
    setOverviewLoading(true);
    setOverviewNotice(null);
    try {
      const [growthRes, salesRes] = await Promise.allSettled([
        fetch('/api/issue-certificate?mode=growth_hub_admin_overview', {
          headers: { Authorization: `Bearer ${accessToken}` }
        }).then((r) => r.json().catch(() => ({}))),
        adminGetSalesReports()
      ]);

      if (growthRes.status === 'fulfilled' && growthRes.value && !growthRes.value.error) {
        setGrowthOverview(growthRes.value);
        const ns = growthRes.value.networkSettings;
        if (ns) {
          setSettingsForm({
            minReferralsForPartner: ns.min_referrals_for_partner ?? 5,
            minReferralsForManager: ns.min_referrals_for_manager ?? 25,
            minActiveAssociatesForManager: ns.min_active_associates_for_manager ?? 3,
            compensationLiveEnabled: ns.compensation_live_enabled !== false
          });
        }
      }

      if (salesRes.status === 'fulfilled' && salesRes.value) {
        setSalesReports(salesRes.value);
      } else if (salesRes.status === 'rejected') {
        setOverviewNotice(
          salesRes.reason?.message || 'Sales Hub Worker metrics could not be loaded right now.'
        );
      }
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  // Server-side authoritative admin verification on mount & refresh
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        if (!cancelled) navigate('/workspace', { replace: true });
        return;
      }

      try {
        const res = await fetch('/api/submit-payment-utr', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'workspace_admin_session' })
        });
        const data = await res.json().catch(() => ({}));

        if (cancelled) return;

        if (!res.ok || !data.authorized || !data.isAdmin) {
          // If user is a regular approved workspace user, send them back to /workspace/home
          const partnerRes = await fetch('/api/submit-payment-utr', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`
            },
            body: JSON.stringify({ action: 'growth_partner_session' })
          });
          const partnerData = await partnerRes.json().catch(() => ({}));
          if (!cancelled && partnerRes.ok && partnerData.authorized) {
            navigate('/workspace/home', { replace: true });
            return;
          }
          await supabase.auth.signOut();
          navigate('/workspace', { replace: true });
          return;
        }

        setAdminUser(data.admin);
        setAuthLoading(false);
        await loadOverviewData(session.access_token);
      } catch {
        if (!cancelled) navigate('/workspace', { replace: true });
      }
    })();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') navigate('/workspace', { replace: true });
    });

    return () => {
      cancelled = true;
      subscription?.unsubscribe();
    };
  }, [navigate, loadOverviewData]);

  const handleRefreshOverview = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      await loadOverviewData(session.access_token);
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsFeedback(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/issue-certificate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`
        },
        body: JSON.stringify({
          action: 'growth_hub_admin_update_settings',
          min_referrals_for_partner: Number(settingsForm.minReferralsForPartner),
          min_referrals_for_manager: Number(settingsForm.minReferralsForManager),
          min_active_associates_for_manager: Number(settingsForm.minActiveAssociatesForManager),
          compensation_live_enabled: Boolean(settingsForm.compensationLiveEnabled)
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Could not update workspace settings.');
      }
      setSettingsFeedback({ isError: false, text: 'Workspace settings saved successfully.' });
      if (session?.access_token) await loadOverviewData(session.access_token);
    } catch (err) {
      setSettingsFeedback({ isError: true, text: err.message || 'Settings update failed.' });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate('/workspace', { replace: true });
  };

  if (authLoading) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-purple-700" />
        <span className="text-sm font-semibold">Verifying DAKH Workspace Admin session...</span>
      </div>
    );
  }

  // Real overview metrics from backend APIs
  const partners = growthOverview?.partners || [];
  const pendingPartners = partners.filter((p) => p.status === 'Pending').length;
  const approvedPartners = partners.filter((p) => p.status === 'Approved').length;
  const pendingWithdrawals = (growthOverview?.withdrawals || []).filter((w) => w.status === 'Pending');
  const pendingWithdrawalAmount = pendingWithdrawals.reduce((sum, w) => sum + Number(w.amount || 0), 0);
  const pendingPromotions = (growthOverview?.promotions || []).filter((p) => p.status === 'Pending').length;
  const verifiedReferrals = (growthOverview?.attributions || []).filter((a) => a.status === 'Credited').length;

  const salesSummary = salesReports?.summary || {};
  const totalLeads = Number(salesSummary.totalLeads || 0);
  const totalCalls = Number(salesSummary.totalCalls || 0);
  const interestedLeads = Number(salesSummary.interestedLeads || 0);
  const convertedLeads = Number(salesSummary.convertedLeads || 0);
  const pendingFollowUps = Number(salesSummary.pendingFollowUps || 0);
  const optedOutLeads = Number(salesSummary.optedOutLeads || 0);

  const navItems = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'growth', label: 'Growth Hub', icon: Handshake, badge: pendingPartners + pendingWithdrawals.length + pendingPromotions },
    { id: 'sales', label: 'Sales Hub', icon: PhoneCall, badge: pendingFollowUps },
    { id: 'settings', label: 'Settings', icon: Settings }
  ];

  const activeTabLabel = navItems.find((item) => item.id === effectiveTab)?.label || 'Overview';

  const sidebarMarkup = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200/90">
      <div className="h-16 px-5 flex items-center gap-2.5 border-b border-slate-100">
        <Link to="/" className="inline-flex items-center gap-2.5">
          <img src="/dakh-navbar-logo.png" alt="DAKH Logo" className="w-8 h-8 object-contain" />
          <div className="leading-tight">
            <span className="block font-black text-slate-950 text-base tracking-tight">DAKH</span>
            <span className="block text-[11px] font-bold text-purple-700">Workspace Admin</span>
          </div>
        </Link>
      </div>

      {/* Strictly 4 Sidebar Tabs: Overview, Growth Hub, Sales Hub, Settings */}
      <nav className="flex-1 p-3.5 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = effectiveTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileNavOpen(false);
                if (partnerId) {
                  navigate('/workspace/admin');
                }
              }}
              className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-bold transition-colors cursor-pointer ${
                isActive
                  ? 'bg-purple-50 text-purple-800 border border-purple-200/70'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon className="w-4 h-4" />
                {item.label}
              </span>
              {item.badge > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 text-[10px] font-extrabold">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-3.5 border-t border-slate-100 space-y-2">
        <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/70">
          <div className="text-[11px] font-bold text-slate-900 truncate">{adminUser?.fullName || 'DAKH Admin'}</div>
          <div className="text-[10px] text-slate-500 truncate">{adminUser?.email}</div>
        </div>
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
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-[100dvh]">
        {sidebarMarkup}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 max-w-[82vw] h-full shadow-2xl">{sidebarMarkup}</div>
          <div className="flex-1 bg-slate-950/40" onClick={() => setMobileNavOpen(false)} />
        </div>
      )}

      {/* Main Content */}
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
          <span className="font-black text-slate-950 text-sm">DAKH Admin • {activeTabLabel}</span>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-purple-50 text-purple-700">
            {adminUser?.role || 'Admin'}
          </span>
        </header>

        <main className="w-full max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
          {/* ================= 1. OVERVIEW TAB ================= */}
          {effectiveTab === 'overview' && (
            <>
              <section className="bg-white rounded-2xl border border-slate-200/90 p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h1 className="text-2xl sm:text-[26px] font-extrabold text-slate-950 tracking-tight">
                      Workspace Admin Overview
                    </h1>
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {adminUser?.role || 'SuperAdmin'} Verified
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-500 mt-1">
                    Unified command center for DAKH Growth Network and Cloudflare D1 Sales Hub operations.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('growth')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] text-white text-xs font-bold cursor-pointer"
                  >
                    <Handshake className="w-3.5 h-3.5" />
                    Manage Growth Hub
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('sales')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-purple-800 text-white text-xs font-bold cursor-pointer"
                  >
                    <PhoneCall className="w-3.5 h-3.5" />
                    Manage Sales Hub
                  </button>
                  <button
                    type="button"
                    onClick={handleRefreshOverview}
                    disabled={overviewLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${overviewLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
              </section>

              {overviewNotice && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{overviewNotice}</span>
                </div>
              )}

              {/* Growth Network KPIs */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <Handshake className="w-4 h-4 text-purple-700" />
                    Growth Network Summary
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('growth')}
                    className="text-xs font-bold text-purple-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    Open Growth Hub <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                  <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                    <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                      <span>Active Growth Team</span>
                      <Users className="w-4 h-4 text-purple-700" />
                    </div>
                    <div className="text-2xl font-black text-slate-950 mt-2">{approvedPartners}</div>
                    <div className="text-[11px] text-slate-500 mt-1">{pendingPartners} pending approval</div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                    <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                      <span>Verified Referrals</span>
                      <TrendingUp className="w-4 h-4 text-emerald-600" />
                    </div>
                    <div className="text-2xl font-black text-emerald-700 mt-2">{verifiedReferrals}</div>
                    <div className="text-[11px] text-slate-500 mt-1">Credited commissions</div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                    <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                      <span>Pending Withdrawals</span>
                      <Wallet className="w-4 h-4 text-amber-600" />
                    </div>
                    <div className="text-2xl font-black text-slate-950 mt-2">{pendingWithdrawals.length}</div>
                    <div className="text-[11px] text-slate-500 mt-1">{formatINR(pendingWithdrawalAmount)} requested</div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                    <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                      <span>Promotion Requests</span>
                      <Award className="w-4 h-4 text-purple-700" />
                    </div>
                    <div className="text-2xl font-black text-purple-800 mt-2">{pendingPromotions}</div>
                    <div className="text-[11px] text-slate-500 mt-1">Awaiting admin review</div>
                  </div>
                </div>
              </section>

              {/* Sales Hub KPIs */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <PhoneCall className="w-4 h-4 text-purple-700" />
                    Sales Hub Summary (Cloudflare D1)
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('sales')}
                    className="text-xs font-bold text-purple-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    Open Sales Hub <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                  <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                    <div className="text-xs font-semibold text-slate-500">Total Business Leads</div>
                    <div className="text-2xl font-black text-slate-950 mt-2">{totalLeads}</div>
                    <div className="text-[11px] text-slate-500 mt-1">{optedOutLeads} opted out (DNC)</div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                    <div className="text-xs font-semibold text-slate-500">Calls Completed</div>
                    <div className="text-2xl font-black text-slate-950 mt-2">{totalCalls}</div>
                    <div className="text-[11px] text-slate-500 mt-1">Logged across all callers</div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                    <div className="text-xs font-semibold text-slate-500">Interested / Converted</div>
                    <div className="text-2xl font-black text-emerald-700 mt-2">
                      {interestedLeads + convertedLeads}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">{convertedLeads} converted</div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
                    <div className="text-xs font-semibold text-slate-500 flex items-center justify-between">
                      <span>Pending Follow-Ups</span>
                      <Calendar className="w-4 h-4 text-purple-700" />
                    </div>
                    <div className="text-2xl font-black text-purple-800 mt-2">{pendingFollowUps}</div>
                    <div className="text-[11px] text-slate-500 mt-1">Scheduled callbacks</div>
                  </div>
                </div>
              </section>

              {/* Quick Navigation & System Status */}
              <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-3">
                  <h3 className="text-sm font-extrabold text-slate-950">Pending Administrative Actions</h3>
                  <div className="space-y-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setActiveTab('growth')}
                      className="w-full p-3 rounded-xl bg-slate-50 hover:bg-purple-50 border border-slate-200/80 flex items-center justify-between cursor-pointer transition-colors"
                    >
                      <span className="font-semibold text-slate-700">Partner &amp; Associate Approvals</span>
                      <span className="font-black text-purple-800">{pendingPartners}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('growth')}
                      className="w-full p-3 rounded-xl bg-slate-50 hover:bg-purple-50 border border-slate-200/80 flex items-center justify-between cursor-pointer transition-colors"
                    >
                      <span className="font-semibold text-slate-700">Pending UPI Withdrawals</span>
                      <span className="font-black text-purple-800">{pendingWithdrawals.length}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('sales')}
                      className="w-full p-3 rounded-xl bg-slate-50 hover:bg-purple-50 border border-slate-200/80 flex items-center justify-between cursor-pointer transition-colors"
                    >
                      <span className="font-semibold text-slate-700">Sales Hub Pending Follow-Ups</span>
                      <span className="font-black text-purple-800">{pendingFollowUps}</span>
                    </button>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-3">
                  <h3 className="text-sm font-extrabold text-slate-950 flex items-center gap-2">
                    <Server className="w-4 h-4 text-purple-700" />
                    Connected Portals &amp; Infrastructure
                  </h3>
                  <div className="space-y-2 text-xs text-slate-600">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
                      <span>Supabase Auth &amp; Growth Ledger</span>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[11px]">
                        Connected
                      </span>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
                      <span>Cloudflare Sales Hub (D1)</span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${
                          salesReports ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {salesReports ? 'Online' : 'Checking'}
                      </span>
                    </div>
                    <Link
                      to="/admin/dashboard"
                      className="w-full p-3 rounded-xl bg-purple-50/70 hover:bg-purple-100/70 border border-purple-200/70 flex items-center justify-between font-bold text-purple-800 transition-colors"
                    >
                      <span>Open Internship &amp; Certificate Admin Portal</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              </section>
            </>
          )}

          {/* ================= 2. GROWTH HUB TAB ================= */}
          {effectiveTab === 'growth' &&
            (partnerId ? (
              <AdminPartnerDetail
                partnerId={partnerId}
                onBack={() => navigate('/workspace/admin')}
                onSelectPartner={(id) => navigate(`/workspace/admin/partner/${encodeURIComponent(id)}`)}
              />
            ) : (
              <AdminGrowthPartners
                onSelectPartner={(id) => navigate(`/workspace/admin/partner/${encodeURIComponent(id)}`)}
              />
            ))}

          {/* ================= 3. SALES HUB TAB ================= */}
          {effectiveTab === 'sales' && <AdminSalesHub />}

          {/* ================= 4. SETTINGS TAB ================= */}
          {effectiveTab === 'settings' && (
            <section className="max-w-5xl space-y-6">
              <div className="bg-white rounded-2xl border border-slate-200/90 p-6 space-y-4">
                <div>
                  <h1 className="text-xl font-extrabold text-slate-950">Workspace Admin Settings</h1>
                  <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                    Server-verified administrator identity, promotion thresholds, and connected infrastructure.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <span className="text-slate-500 block">Verified Admin Email</span>
                    <span className="font-bold text-slate-900 break-all">{adminUser?.email}</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <span className="text-slate-500 block">Server Role</span>
                    <span className="font-bold text-purple-800">{adminUser?.role}</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <span className="text-slate-500 block">Sales Hub Worker</span>
                    <span className="font-mono text-[11px] text-slate-700 break-all">
                      {SALES_HUB_WORKER_URL.replace(/^https?:\/\//, '')}
                    </span>
                  </div>
                </div>
              </div>

              <form onSubmit={handleSaveSettings} className="bg-white rounded-2xl border border-slate-200/90 p-6 space-y-4">
                <div>
                  <h2 className="text-base font-extrabold text-slate-950">Growth Network Promotion &amp; Payout Rules</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Configure career progression targets and live compensation status without modifying code.
                  </p>
                </div>

                {settingsFeedback && (
                  <div
                    className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                      settingsFeedback.isError
                        ? 'bg-red-50 border border-red-200 text-red-700'
                        : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                    }`}
                  >
                    {settingsFeedback.isError ? <AlertCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                    <span>{settingsFeedback.text}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Min Referrals (Associate → Partner)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={settingsForm.minReferralsForPartner}
                      onChange={(e) =>
                        setSettingsForm((s) => ({ ...s, minReferralsForPartner: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-semibold focus:bg-white focus:border-purple-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Min Referrals (Partner → Manager)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={settingsForm.minReferralsForManager}
                      onChange={(e) =>
                        setSettingsForm((s) => ({ ...s, minReferralsForManager: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-semibold focus:bg-white focus:border-purple-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Min Active Associates (Manager)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={settingsForm.minActiveAssociatesForManager}
                      onChange={(e) =>
                        setSettingsForm((s) => ({ ...s, minActiveAssociatesForManager: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-semibold focus:bg-white focus:border-purple-600 focus:outline-none"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(settingsForm.compensationLiveEnabled)}
                    onChange={(e) =>
                      setSettingsForm((s) => ({ ...s, compensationLiveEnabled: e.target.checked }))
                    }
                    className="w-4 h-4 accent-purple-700"
                  />
                  <span className="text-xs font-semibold text-slate-700">
                    Enable live automatic commission crediting on verified ₹399 internship payments
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-6 py-2.5 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50"
                >
                  {savingSettings ? 'Saving...' : 'Save Workspace Settings'}
                </button>
              </form>

              {/* DAKH Organization & Growth Hierarchy */}
              <OrgHierarchyDiagram />

              {/* Visual Representation of Team Earning Idea */}
              <TeamEarningDiagram />
            </section>
          )}
        </main>
      </div>
    </div>
  );
};

export default WorkspaceAdmin;
