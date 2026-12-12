import { useState } from 'react';
import { User, Plus, Trash2, RotateCcw, Network } from 'lucide-react';

const ASSOCIATE_RATE = 70;
const PARTNER_RATE = 30;

const DEFAULT_BRANCHES = [
  { id: 'b-1', name: 'Arun', referrals: 10 },
  { id: 'b-2', name: 'Vijay', referrals: 20 },
  { id: 'b-3', name: 'Kumar', referrals: 30 }
];

const formatINR = (val) => `₹${Number(val || 0).toLocaleString('en-IN')}`;

const TeamEarningDiagram = () => {
  const [branches, setBranches] = useState(DEFAULT_BRANCHES);
  const [newName, setNewName] = useState('');
  const [newReferrals, setNewReferrals] = useState('10');

  const totalReferrals = branches.reduce((sum, b) => sum + Math.max(0, Number(b.referrals) || 0), 0);
  const totalPartnerCommission = totalReferrals * PARTNER_RATE;
  const totalAssociateEarnings = totalReferrals * ASSOCIATE_RATE;

  const handleAddBranch = (e) => {
    e.preventDefault();
    const cleanName = newName.trim() || `Associate ${branches.length + 1}`;
    const cleanCount = Math.max(1, Math.min(500, Math.floor(Number(newReferrals) || 10)));
    setBranches((prev) => [
      ...prev,
      { id: `b-${Date.now()}`, name: cleanName, referrals: cleanCount }
    ]);
    setNewName('');
    setNewReferrals('10');
  };

  const handleUpdateReferrals = (id, nextVal) => {
    const clean = Math.max(0, Math.min(500, Math.floor(Number(nextVal) || 0)));
    setBranches((prev) => prev.map((b) => (b.id === id ? { ...b, referrals: clean } : b)));
  };

  const handleRemoveBranch = (id) => {
    setBranches((prev) => (prev.length > 1 ? prev.filter((b) => b.id !== id) : prev));
  };

  const handleReset = () => {
    setBranches(DEFAULT_BRANCHES);
    setNewName('');
    setNewReferrals('10');
  };

  // Compute proportional column centers (%) for crisp SVG orthogonal connectors
  const count = branches.length;
  const colCenterPct = (idx) => ((idx + 0.5) / Math.max(1, count)) * 100;
  // Right-side "Your Commission" box center inside each column (~75% across the column)
  const commCenterPct = (idx) => ((idx + 0.74) / Math.max(1, count)) * 100;

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
      {/* Header */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-950 flex items-center gap-2">
            <Network className="w-4 h-4 text-purple-700" />
            Visual Representation of Team Earning Idea
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Single-level team commission flow (₹70 to Associate + ₹30 to Growth Partner per verified ₹399 referral). Add an associate or adjust referrals to simulate earnings.
          </p>
        </div>
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold shrink-0 cursor-pointer transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Example
        </button>
      </div>

      <div className="p-5 sm:p-6 space-y-5">
        {/* Interactive Add Referral Branch Controls */}
        <form
          onSubmit={handleAddBranch}
          className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Associate name (e.g. Karthik)"
            maxLength={28}
            className="flex-1 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-800 focus:border-purple-600 focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <input
              type="number"
              min="1"
              max="500"
              value={newReferrals}
              onChange={(e) => setNewReferrals(e.target.value)}
              aria-label="Paid Referrals"
              className="w-28 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-900 focus:border-purple-600 focus:outline-none"
            />
            <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">Paid Referrals</span>
          </div>
          <button
            type="submit"
            disabled={branches.length >= 6}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Referral Node
          </button>
        </form>

        {/* Visual Flowchart Canvas */}
        <div className="rounded-2xl bg-[#f8fafc] border border-slate-200/90 p-5 sm:p-6 overflow-x-auto">
          <div style={{ minWidth: `${Math.max(680, count * 235)}px` }} className="mx-auto">
            {/* ROW 1: ROOT NODE — YOU (Growth Partner) */}
            <div className="flex justify-center">
              <div className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#2e1065] text-white shadow-sm border border-purple-400/30">
                <User className="w-4 h-4 text-purple-300" />
                <span className="text-xs sm:text-sm font-extrabold tracking-tight">
                  YOU — Growth Partner
                </span>
                <span className="ml-1 px-2 py-0.5 rounded-full bg-purple-500/30 text-purple-100 text-[10px] font-bold">
                  {count} Associate{count > 1 ? 's' : ''}
                </span>
              </div>
            </div>

            {/* TOP BRANCHING SVG CONNECTORS */}
            <svg
              viewBox="0 0 1000 54"
              preserveAspectRatio="none"
              className="w-full h-11 block"
              aria-hidden="true"
            >
              {/* Stem from center root */}
              <line x1="500" y1="0" x2="500" y2="24" stroke="#94a3b8" strokeWidth="1.8" />
              {/* Horizontal bus bar across first to last associate */}
              {count > 1 && (
                <line
                  x1={colCenterPct(0) * 10}
                  y1="24"
                  x2={colCenterPct(count - 1) * 10}
                  y2="24"
                  stroke="#94a3b8"
                  strokeWidth="1.8"
                />
              )}
              {/* Drop arrows to each associate */}
              {branches.map((b, idx) => {
                const cx = colCenterPct(idx) * 10;
                return (
                  <g key={b.id}>
                    <line x1={cx} y1="24" x2={cx} y2="49" stroke="#94a3b8" strokeWidth="1.8" />
                    <polygon points={`${cx - 5},45 ${cx + 5},45 ${cx},53`} fill="#94a3b8" />
                  </g>
                );
              })}
            </svg>

            {/* ROW 2: ASSOCIATE COLUMNS */}
            <div
              className="grid gap-4"
              style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
            >
              {branches.map((b) => {
                const refs = Math.max(0, Number(b.referrals) || 0);
                const assocEarn = refs * ASSOCIATE_RATE;
                const partnerEarn = refs * PARTNER_RATE;

                return (
                  <div key={b.id} className="flex flex-col items-center">
                    {/* Associate Box */}
                    <div className="w-full max-w-[230px] px-3.5 py-2.5 rounded-xl bg-indigo-950 text-white border border-indigo-800/80 shadow-xs flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <User className="w-3.5 h-3.5 text-purple-300 shrink-0" />
                        <span className="text-xs font-bold truncate">
                          {b.name} — Growth Associate
                        </span>
                      </div>
                      {branches.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveBranch(b.id)}
                          title="Remove associate"
                          className="p-1 rounded hover:bg-white/10 text-indigo-300 hover:text-rose-300 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {/* Arrow down to Paid Referrals */}
                    <div className="flex flex-col items-center">
                      <div className="w-[1.8px] h-4 bg-slate-400" />
                      <div className="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-t-[6px] border-t-slate-400" />
                    </div>

                    {/* Paid Referrals Node (editable inline) */}
                    <div className="px-3 py-2 rounded-xl bg-purple-700 text-white shadow-xs flex items-center gap-2 text-xs font-extrabold">
                      <button
                        type="button"
                        onClick={() => handleUpdateReferrals(b.id, Math.max(0, refs - 5))}
                        className="w-5 h-5 rounded-md bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                        aria-label={`Decrease ${b.name} referrals`}
                      >
                        −
                      </button>
                      <span className="whitespace-nowrap">{refs} Paid Referrals</span>
                      <button
                        type="button"
                        onClick={() => handleUpdateReferrals(b.id, refs + 5)}
                        className="w-5 h-5 rounded-md bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                        aria-label={`Increase ${b.name} referrals`}
                      >
                        +
                      </button>
                    </div>

                    {/* Split Fork SVG */}
                    <svg viewBox="0 0 220 34" className="w-full max-w-[230px] h-7 block" aria-hidden="true">
                      <line x1="110" y1="0" x2="110" y2="14" stroke="#94a3b8" strokeWidth="1.8" />
                      <line x1="54" y1="14" x2="166" y2="14" stroke="#94a3b8" strokeWidth="1.8" />
                      <line x1="54" y1="14" x2="54" y2="29" stroke="#94a3b8" strokeWidth="1.8" />
                      <polygon points="49,25 59,25 54,33" fill="#94a3b8" />
                      <line x1="166" y1="14" x2="166" y2="29" stroke="#94a3b8" strokeWidth="1.8" />
                      <polygon points="161,25 171,25 166,33" fill="#94a3b8" />
                    </svg>

                    {/* Split Commission Nodes */}
                    <div className="w-full max-w-[230px] grid grid-cols-2 gap-2 text-center">
                      <div className="p-2.5 rounded-xl bg-slate-700 text-white border border-slate-600">
                        <div className="text-[11px] font-bold leading-snug">
                          {b.name} earns
                        </div>
                        <div className="text-xs font-black text-slate-100 mt-0.5">
                          {formatINR(assocEarn)}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-indigo-900 text-white border border-indigo-700">
                        <div className="text-[11px] font-bold leading-snug text-indigo-100">
                          Your Commission
                        </div>
                        <div className="text-xs font-black text-amber-300 mt-0.5">
                          {formatINR(partnerEarn)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* BOTTOM CONVERGING SVG CONNECTORS (from each "Your Commission" box to Total) */}
            <svg
              viewBox="0 0 1000 54"
              preserveAspectRatio="none"
              className="w-full h-11 block"
              aria-hidden="true"
            >
              {branches.map((b, idx) => {
                const cx = commCenterPct(idx) * 10;
                return (
                  <line key={b.id} x1={cx} y1="0" x2={cx} y2="26" stroke="#94a3b8" strokeWidth="1.8" />
                );
              })}
              {count > 1 && (
                <line
                  x1={commCenterPct(0) * 10}
                  y1="26"
                  x2={commCenterPct(count - 1) * 10}
                  y2="26"
                  stroke="#94a3b8"
                  strokeWidth="1.8"
                />
              )}
              {count === 1 && (
                <line
                  x1={commCenterPct(0) * 10}
                  y1="26"
                  x2="500"
                  y2="26"
                  stroke="#94a3b8"
                  strokeWidth="1.8"
                />
              )}
              <line x1="500" y1="26" x2="500" y2="49" stroke="#94a3b8" strokeWidth="1.8" />
              <polygon points="495,45 505,45 500,53" fill="#94a3b8" />
            </svg>

            {/* ROW 3: TOTAL TEAM COMMISSION NODE */}
            <div className="flex justify-center">
              <div className="px-7 py-3.5 rounded-2xl bg-amber-950 text-white border border-amber-700/70 shadow-sm text-center">
                <div className="text-xs font-bold text-amber-200">
                  Your Total Team Commission
                </div>
                <div className="text-xl sm:text-2xl font-black text-white mt-0.5">
                  {formatINR(totalPartnerCommission)}
                </div>
                <div className="text-[10px] text-amber-200/80 mt-0.5">
                  {totalReferrals} Paid Team Referrals • Associates Total: {formatINR(totalAssociateEarnings)}
                </div>
              </div>
            </div>
          </div>
        </div>

        <p className="text-[11px] text-slate-500">
          Illustrative simulation only (₹70 Associate + ₹30 Partner per verified ₹399 internship registration; ₹100 total commission cap). Actual earnings depend on verified paid registrations.
        </p>
      </div>
    </div>
  );
};

export default TeamEarningDiagram;
