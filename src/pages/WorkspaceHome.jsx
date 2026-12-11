import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LogOut, Handshake, Loader2 } from 'lucide-react';
import { supabase } from '../lib/supabase';

const WorkspaceHome = () => {
  const navigate = useNavigate();
  const [partner, setPartner] = useState(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const verifyActivePartnerSession = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled) return;

      if (!session?.access_token) {
        navigate('/workspace', { replace: true });
        return;
      }

      try {
        // Authoritative server-side verification (blocks Suspended/Pending/Unauthorized immediately)
        const res = await fetch('/api/submit-payment-utr', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'growth_partner_session' })
        });

        const data = await res.json().catch(() => ({}));
        if (cancelled) return;

        if (!res.ok || !data.authorized || !data.partner) {
          await supabase.auth.signOut();
          navigate('/workspace', { replace: true });
          return;
        }

        setPartner(data.partner);
        setChecking(false);
      } catch {
        if (!cancelled) {
          navigate('/workspace', { replace: true });
        }
      }
    };

    verifyActivePartnerSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        navigate('/workspace', { replace: true });
      }
    });

    return () => {
      cancelled = true;
      subscription?.unsubscribe();
    };
  }, [navigate]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate('/workspace', { replace: true });
  };

  if (checking) {
    return (
      <div className="min-h-[100dvh] bg-[#f6f5fa] flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-purple-700" />
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#f6f5fa] flex flex-col">
      {/* Clean Minimal Top Bar */}
      <header className="w-full bg-white border-b border-slate-200/80 px-5 sm:px-8 h-16 flex items-center justify-between">
        <Link to="/" className="inline-flex items-center gap-2.5">
          <img
            src="/dakh-navbar-logo.png"
            alt="DAKH Edu Solutions"
            className="w-8 h-8 object-contain"
          />
          <span className="font-black text-slate-950 text-base tracking-tight">
            DAKH <span className="text-purple-700 font-bold">Workspace</span>
          </span>
        </Link>

        <div className="flex items-center gap-3">
          <span className="hidden sm:inline text-xs font-semibold text-slate-500">
            {partner?.email}
          </span>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </header>

      {/* Clean Empty Canvas with Welcome Symbol */}
      <main className="flex-1 flex items-center justify-center p-6">
        <div className="text-center max-w-md">
          <div className="w-20 h-20 rounded-3xl bg-white border border-slate-200/80 shadow-sm flex items-center justify-center mx-auto mb-6">
            <Handshake className="w-10 h-10 text-purple-700" strokeWidth={1.75} />
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-950 tracking-tight">
            Welcome, {partner?.fullName || 'Growth Partner'}
          </h1>
          <p className="text-slate-500 text-sm sm:text-base mt-2.5">
            Your DAKH Growth Partner workspace is ready.
          </p>
        </div>
      </main>
    </div>
  );
};

export default WorkspaceHome;
