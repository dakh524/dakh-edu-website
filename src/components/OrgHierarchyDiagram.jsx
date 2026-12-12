import { Building2 } from 'lucide-react';

const ASSOCIATES = [
  { id: 'ga-1', gpIndex: 0, cx: 83 },
  { id: 'ga-2', gpIndex: 0, cx: 225 },
  { id: 'ga-3', gpIndex: 1, cx: 367 },
  { id: 'ga-4', gpIndex: 1, cx: 509 },
  { id: 'ga-5', gpIndex: 2, cx: 651 },
  { id: 'ga-6', gpIndex: 2, cx: 793 },
  { id: 'ga-7', gpIndex: 3, cx: 935 },
  { id: 'ga-8', gpIndex: 3, cx: 1077 },
];

const GROWTH_PARTNERS = [
  { id: 'gp-1', label: 'GROWTH PARTNER 01', gmIndex: 0, cx: 154 },
  { id: 'gp-2', label: 'GROWTH PARTNER 02', gmIndex: 0, cx: 438 },
  { id: 'gp-3', label: 'GROWTH PARTNER 03', gmIndex: 1, cx: 722 },
  { id: 'gp-4', label: 'GROWTH PARTNER 04', gmIndex: 1, cx: 1006 },
];

const GROWTH_MANAGERS = [
  { id: 'gm-1', label: 'GROWTH MANAGER', cx: 296 },
  { id: 'gm-2', label: 'GROWTH MANAGER', cx: 864 },
];

const OrgHierarchyDiagram = () => {
  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
      {/* Header */}
      <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-purple-700 bg-purple-50 border border-purple-200/70 px-2.5 py-0.5 rounded-full">
            <Building2 className="w-3.5 h-3.5" />
            Organizational Hierarchy
          </span>
          <h2 className="text-base sm:text-lg font-extrabold text-slate-950 mt-1.5">
            DAKH Edu Solutions — Growth &amp; Operations Structure
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Reporting structure from Founder &amp; CEO through Business Growth Executive, Growth Managers, Growth Partners, and Growth Associates.
          </p>
        </div>

        {/* Compact Tier Legend */}
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-600 shrink-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-purple-50 border border-purple-200 text-purple-900">
            <span className="w-2 h-2 rounded-full bg-[#4c1d95]" />
            Leadership
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
            <span className="w-2 h-2 rounded-full bg-[#92400e]" />
            Growth Exec
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-800">
            <span className="w-2 h-2 rounded-full bg-slate-600" />
            Teams &amp; Partners
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900">
            <span className="w-2 h-2 rounded-full bg-[#075985]" />
            Associates
          </span>
        </div>
      </div>

      {/* Scrollable Diagram Canvas */}
      <div className="p-4 sm:p-6 bg-slate-50/70 overflow-x-auto">
        <div className="min-w-[860px] bg-[#141519] rounded-2xl border border-slate-800 p-4 sm:p-6 shadow-sm">
          <svg
            viewBox="0 0 1160 505"
            className="w-full h-auto block select-none"
            role="img"
            aria-label="DAKH Edu Solutions organizational hierarchy diagram"
          >
            <defs>
              <marker
                id="org-arrow"
                viewBox="0 0 10 10"
                refX="7"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 1 1.5 L 8 5 L 1 8.5" fill="none" stroke="#8b92a1" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </marker>
            </defs>

            {/* ================= CONNECTORS ================= */}
            {/* Level 1 -> Level 2 */}
            <g fill="none" stroke="#6b7280" strokeWidth="1.4" markerEnd="url(#org-arrow)">
              {/* Founder -> HR & People Operations */}
              <path d="M 248 74 V 92 H 105 V 110" />
              {/* Founder -> Business Growth Executive */}
              <path d="M 296 74 V 110" />
              {/* Founder -> Technical & Operations Team */}
              <path d="M 344 74 V 92 H 506 V 110" />
            </g>

            {/* Level 2 (Business Growth Executive) -> Level 3 (Growth Managers) */}
            <g fill="none" stroke="#6b7280" strokeWidth="1.4" markerEnd="url(#org-arrow)">
              {/* BGE -> Left Growth Manager */}
              <path d="M 296 178 V 218" />
              {/* BGE -> Right Growth Manager */}
              <path d="M 332 178 V 198 H 864 V 218" />
            </g>

            {/* Level 3 (Growth Managers) -> Level 4 (Growth Partners) */}
            <g fill="none" stroke="#6b7280" strokeWidth="1.4" markerEnd="url(#org-arrow)">
              {GROWTH_PARTNERS.map((gp) => {
                const gm = GROWTH_MANAGERS[gp.gmIndex];
                const isLeft = gp.cx < gm.cx;
                const startX = isLeft ? gm.cx - 16 : gm.cx + 16;
                return (
                  <path
                    key={`line-gm-${gp.id}`}
                    d={`M ${startX} 274 V 298 H ${gp.cx} V 322`}
                  />
                );
              })}
            </g>

            {/* Level 4 (Growth Partners) -> Level 5 (Growth Associates) */}
            <g fill="none" stroke="#6b7280" strokeWidth="1.4" markerEnd="url(#org-arrow)">
              {ASSOCIATES.map((ga) => {
                const gp = GROWTH_PARTNERS[ga.gpIndex];
                const isLeft = ga.cx < gp.cx;
                const startX = isLeft ? gp.cx - 14 : gp.cx + 14;
                return (
                  <path
                    key={`line-gp-${ga.id}`}
                    d={`M ${startX} 378 V 402 H ${ga.cx} V 426`}
                  />
                );
              })}
            </g>

            {/* ================= LEVEL 1: FOUNDER & CEO ================= */}
            <g>
              <rect
                x="184"
                y="16"
                width="224"
                height="58"
                rx="13"
                fill="#271e39"
                stroke="#4c3875"
                strokeWidth="1.2"
              />
              <text
                x="296"
                y="41"
                textAnchor="middle"
                fill="#f8fafc"
                fontSize="11.5"
                fontWeight="800"
                letterSpacing="0.5"
              >
                FOUNDER &amp; CEO
              </text>
              <text
                x="296"
                y="58"
                textAnchor="middle"
                fill="#d8ccf2"
                fontSize="10.5"
                fontWeight="700"
                letterSpacing="0.4"
              >
                DAKH EDU SOLUTIONS
              </text>
            </g>

            {/* ================= LEVEL 2: EXECUTIVE & CORE TEAMS ================= */}
            {/* HR & People Operations */}
            <g>
              <rect
                x="21"
                y="112"
                width="168"
                height="62"
                rx="13"
                fill="#3b3e47"
                stroke="#525663"
                strokeWidth="1.2"
              />
              <text
                x="105"
                y="139"
                textAnchor="middle"
                fill="#f1f5f9"
                fontSize="10.5"
                fontWeight="800"
                letterSpacing="0.3"
              >
                HR &amp; PEOPLE
              </text>
              <text
                x="105"
                y="155"
                textAnchor="middle"
                fill="#e2e8f0"
                fontSize="10.5"
                fontWeight="800"
                letterSpacing="0.3"
              >
                OPERATIONS
              </text>
            </g>

            {/* Business Growth Executive */}
            <g>
              <rect
                x="202"
                y="112"
                width="188"
                height="66"
                rx="13"
                fill="#4a3022"
                stroke="#7c4e35"
                strokeWidth="1.2"
              />
              <text
                x="296"
                y="134"
                textAnchor="middle"
                fill="#fff7ed"
                fontSize="10.5"
                fontWeight="800"
                letterSpacing="0.3"
              >
                BUSINESS GROWTH
              </text>
              <text
                x="296"
                y="149"
                textAnchor="middle"
                fill="#fff7ed"
                fontSize="10.5"
                fontWeight="800"
                letterSpacing="0.3"
              >
                EXECUTIVE
              </text>
              <text
                x="296"
                y="166"
                textAnchor="middle"
                fill="#fed7aa"
                fontSize="11"
                fontWeight="800"
              >
                ₹2–4 LPA
              </text>
            </g>

            {/* Technical & Operations Team */}
            <g>
              <rect
                x="408"
                y="112"
                width="196"
                height="62"
                rx="13"
                fill="#3b3e47"
                stroke="#525663"
                strokeWidth="1.2"
              />
              <text
                x="506"
                y="139"
                textAnchor="middle"
                fill="#f1f5f9"
                fontSize="10.5"
                fontWeight="800"
                letterSpacing="0.3"
              >
                TECHNICAL &amp; OPERATIONS
              </text>
              <text
                x="506"
                y="155"
                textAnchor="middle"
                fill="#e2e8f0"
                fontSize="10.5"
                fontWeight="800"
                letterSpacing="0.3"
              >
                TEAM
              </text>
            </g>

            {/* ================= LEVEL 3: GROWTH MANAGERS ================= */}
            {GROWTH_MANAGERS.map((gm) => (
              <g key={gm.id}>
                <rect
                  x={gm.cx - 95}
                  y="220"
                  width="190"
                  height="54"
                  rx="13"
                  fill="#271e39"
                  stroke="#4c3875"
                  strokeWidth="1.2"
                />
                <text
                  x={gm.cx}
                  y="251"
                  textAnchor="middle"
                  fill="#f8fafc"
                  fontSize="11.5"
                  fontWeight="800"
                  letterSpacing="0.5"
                >
                  {gm.label}
                </text>
              </g>
            ))}

            {/* ================= LEVEL 4: GROWTH PARTNERS ================= */}
            {GROWTH_PARTNERS.map((gp) => (
              <g key={gp.id}>
                <rect
                  x={gp.cx - 88}
                  y="324"
                  width="176"
                  height="54"
                  rx="13"
                  fill="#3b3e47"
                  stroke="#525663"
                  strokeWidth="1.2"
                />
                <text
                  x={gp.cx}
                  y="355"
                  textAnchor="middle"
                  fill="#f8fafc"
                  fontSize="10.5"
                  fontWeight="800"
                  letterSpacing="0.4"
                >
                  {gp.label}
                </text>
              </g>
            ))}

            {/* ================= LEVEL 5: GROWTH ASSOCIATES ================= */}
            {ASSOCIATES.map((ga) => (
              <g key={ga.id}>
                <rect
                  x={ga.cx - 62}
                  y="428"
                  width="124"
                  height="54"
                  rx="13"
                  fill="#0b2f52"
                  stroke="#174d82"
                  strokeWidth="1.2"
                />
                <text
                  x={ga.cx}
                  y="459"
                  textAnchor="middle"
                  fill="#bae6fd"
                  fontSize="10.5"
                  fontWeight="700"
                >
                  Growth Associates
                </text>
              </g>
            ))}
          </svg>
        </div>
      </div>
    </div>
  );
};

export default OrgHierarchyDiagram;
