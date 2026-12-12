import { useState } from 'react';
import TeamEarningDiagram from './TeamEarningDiagram';
import {
  Globe,
  ChevronDown,
  TrendingUp,
  Briefcase,
  BarChart3,
  LifeBuoy,
  ExternalLink,
  CheckCircle2,
  Award,
  Wallet,
  Clock,
  PhoneCall,
  Users,
  ShieldCheck,
  Code2,
  Smartphone,
  Laptop
} from 'lucide-react';

const formatThreshold = (val, unit) => {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? `${n} ${unit}` : null;
};

const AccordionCard = ({ id, isOpen, onToggle, icon: Icon, title, subtitle, badge, children }) => (
  <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden transition-shadow hover:shadow-xs">
    <button
      type="button"
      onClick={() => onToggle(id)}
      aria-expanded={isOpen}
      className="w-full px-5 sm:px-6 py-4 flex items-center justify-between gap-4 text-left cursor-pointer hover:bg-slate-50/70 transition-colors"
    >
      <div className="flex items-center gap-3.5 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-purple-50 border border-purple-200/70 text-purple-700 flex items-center justify-center shrink-0">
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-950">{title}</h2>
            {badge && (
              <span className="px-2 py-0.5 rounded-full bg-purple-50 border border-purple-200/70 text-purple-800 text-[10px] font-bold">
                {badge}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5 truncate sm:whitespace-normal">{subtitle}</p>
        </div>
      </div>
      <ChevronDown
        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
          isOpen ? 'rotate-180 text-purple-700' : ''
        }`}
      />
    </button>
    {isOpen && (
      <div className="px-5 sm:px-6 pb-6 pt-2 border-t border-slate-100 space-y-5">
        {children}
      </div>
    )}
  </div>
);

const WorkspacePartnerHandbook = ({
  profile,
  referralCode,
  promotionSettings,
  supportWhatsapp,
  supportDisplay
}) => {
  const [openSections, setOpenSections] = useState({
    growth: true,
    sales: false,
    monitoring: false,
    support: true
  });

  const toggleSection = (key) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const partnerRefTarget = formatThreshold(
    promotionSettings?.min_referrals_for_partner,
    'verified paid referrals'
  );
  const managerRefTarget = formatThreshold(
    promotionSettings?.min_referrals_for_manager,
    'verified paid referrals'
  );
  const managerAssocTarget = formatThreshold(
    promotionSettings?.min_active_associates_for_manager,
    'active Growth Associates'
  );

  const whatsappUrl = `https://wa.me/${supportWhatsapp}?text=${encodeURIComponent(
    `Hi DAKH Partner Support, my Partner ID is ${referralCode} (${profile?.fullName || 'Partner'}). I need assistance with:`
  )}`;

  const careerSteps = [
    {
      step: 'Stage 1',
      role: 'Growth Associate',
      summary: 'Join under an approved Growth Partner, refer students to internships, and earn ₹70 per verified ₹399 registration.',
      criteria: 'Approved Workspace onboarding under a Growth Partner.'
    },
    {
      step: 'Stage 2',
      role: 'Growth Partner',
      summary: 'Operate independently, earn ₹100 on direct referrals, build a single-level associate team, and earn ₹30 per verified associate referral.',
      criteria: partnerRefTarget
        ? `Configured target: ${partnerRefTarget} + DAKH Admin evaluation.`
        : 'Admin-configured sales & performance criteria + DAKH Admin approval.'
    },
    {
      step: 'Stage 3',
      role: 'Growth Manager',
      summary: 'Lead and mentor assigned Growth Partner teams with read-only team performance oversight and coaching recommendations.',
      criteria:
        managerRefTarget || managerAssocTarget
          ? `Configured target: ${[managerRefTarget, managerAssocTarget].filter(Boolean).join(' & ')} + leadership evaluation by DAKH Admin.`
          : 'Admin-configured sales, team management & leadership criteria + DAKH Admin approval.'
    }
  ];

  const salesExamples = [
    { service: 'Business Website', value: '₹20,000', low: '₹3,000', high: '₹5,000' },
    { service: 'Web / Mobile Application', value: '₹50,000', low: '₹7,500', high: '₹12,500' },
    { service: 'Custom Software Solution', value: '₹1,00,000', low: '₹15,000', high: '₹25,000' }
  ];

  const monitoringPillars = [
    {
      icon: TrendingUp,
      title: 'Referral Tracking',
      desc: 'Automatic attribution via referral links and manual codes with live Credited, Pending, and Reversed statuses.'
    },
    {
      icon: PhoneCall,
      title: 'Sales Performance',
      desc: 'Assigned business leads, logged call outcomes, interested prospects, and conversion tracking inside Sales Hub.'
    },
    {
      icon: Clock,
      title: 'Follow-Ups',
      desc: 'Scheduled callback reminders and opt-out / contact permission compliance enforced on every lead.'
    },
    {
      icon: Users,
      title: 'Team Contributions',
      desc: 'Single-level associate activity, verified team referrals, and individual associate tracking.'
    },
    {
      icon: Award,
      title: 'Promotion Eligibility',
      desc: 'Career progression evaluated on verified sales consistency, team contribution, and leadership readiness.'
    },
    {
      icon: ShieldCheck,
      title: 'Management Oversight',
      desc: 'Growth Managers guide assigned teams; approvals, commission rates, and payouts remain exclusively Admin-controlled.'
    }
  ];

  return (
    <div className="max-w-4xl space-y-5">
      {/* 1. DAKH GLOBAL GROWTH NETWORK HERO */}
      <section className="bg-white rounded-2xl border border-slate-200/90 p-6 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-5">
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-50 border border-purple-200/80 text-purple-800 text-xs font-bold">
              <Globe className="w-3.5 h-3.5" />
              200+ Growth Associates Worldwide
            </span>
            <span className="text-xs font-bold text-slate-400">DAKH Global Growth Network</span>
          </div>
          <h1 className="text-2xl sm:text-[26px] font-extrabold text-slate-950 tracking-tight">
            Partner Handbook &amp; Support
          </h1>
          <p className="text-sm font-bold text-purple-700 tracking-wide">
            Connect. Contribute. Earn. Grow.
          </p>
          <p className="text-xs sm:text-sm text-slate-600 max-w-2xl leading-relaxed">
            Your operational guide to DAKH Growth Hub, Sales Hub client acquisition, performance tracking, and direct partner support.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row md:flex-col gap-2 shrink-0">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold transition-colors"
          >
            Chat on WhatsApp
            <ExternalLink className="w-4 h-4" />
          </a>
          <div className="text-[11px] text-center text-slate-500 font-semibold">
            Desk: {supportDisplay}
          </div>
        </div>
      </section>

      {/* 2. GROWTH HUB */}
      <AccordionCard
        id="growth"
        isOpen={openSections.growth}
        onToggle={toggleSection}
        icon={TrendingUp}
        title="Growth Hub — Internship Referrals & Progression"
        subtitle="Referral workflow, verified commission split, weekly UPI payouts, and career timeline."
        badge="₹399 Program"
      >
        {/* Referral Workflow */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
            Internship Referral Workflow
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
            {[
              { n: '1', t: 'Share Link / Code', d: 'Share your personal referral link or code from Growth Hub.' },
              { n: '2', t: 'Student Registers', d: 'Student enrolls in the ₹399 internship with your attribution.' },
              { n: '3', t: 'Admin Verifies', d: 'DAKH Admin verifies payment before crediting commission.' },
              { n: '4', t: 'Ledger Credit', d: 'Commission posts automatically to your available wallet.' }
            ].map((s) => (
              <div key={s.n} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-purple-100 text-purple-800 font-black text-[11px] mb-1.5">
                  {s.n}
                </span>
                <div className="font-bold text-slate-900">{s.t}</div>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">{s.d}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Commission & Payout Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-purple-50/60 border border-purple-200/70">
            <div className="text-slate-500 font-semibold">Direct Referral (Partner)</div>
            <div className="text-lg font-black text-purple-900 mt-0.5">₹100</div>
            <p className="text-[11px] text-slate-600 mt-0.5">Per verified ₹399 student registration</p>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-slate-500 font-semibold">Team Referral Split</div>
            <div className="text-lg font-black text-slate-900 mt-0.5">₹70 + ₹30</div>
            <p className="text-[11px] text-slate-600 mt-0.5">₹70 Associate + ₹30 Partner (₹100 cap)</p>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-slate-500 font-semibold flex items-center gap-1">
              <Wallet className="w-3.5 h-3.5 text-purple-700" />
              Payouts &amp; Claims
            </div>
            <div className="text-sm font-extrabold text-slate-900 mt-1">Min ₹100 • Weekly UPI</div>
            <p className="text-[11px] text-slate-600 mt-0.5">Missing referral claims within 24 hours</p>
          </div>
        </div>

        {/* Visual Representation of Team Earning Idea */}
        <TeamEarningDiagram />

        {/* Career Progression Timeline */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
              Career Progression Timeline
            </h3>
            <span className="text-[11px] text-slate-500 font-medium">
              All promotions require DAKH Admin approval
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {careerSteps.map((stage, idx) => (
              <div
                key={stage.role}
                className="relative p-4 rounded-xl bg-slate-50/80 border border-slate-200/90 flex flex-col justify-between gap-2.5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md bg-purple-100 text-purple-800">
                      {stage.step}
                    </span>
                    <span className="text-[11px] font-bold text-slate-400">0{idx + 1}</span>
                  </div>
                  <div className="text-sm font-extrabold text-slate-950">{stage.role}</div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">{stage.summary}</p>
                </div>
                <div className="pt-2 border-t border-slate-200/70 text-[11px] font-semibold text-purple-800">
                  {stage.criteria}
                </div>
              </div>
            ))}
          </div>
        </div>
      </AccordionCard>

      {/* 3. SALES HUB */}
      <AccordionCard
        id="sales"
        isOpen={openSections.sales}
        onToggle={toggleSection}
        icon={Briefcase}
        title="Sales Hub — Client Acquisition & Tech Services"
        subtitle="Assigned business leads, independent client sourcing, and 15%–25% project commission policy."
        badge="15%–25% Commission"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
              <PhoneCall className="w-3.5 h-3.5 text-purple-700" />
              Telecalling &amp; Assigned Business Leads
            </div>
            <p className="text-slate-600 leading-relaxed">
              Contact verified leads assigned to you in Sales Hub, capture client requirements and conversation notes, schedule timely follow-ups, and strictly respect contact permissions and opt-outs.
            </p>
          </div>
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-purple-700" />
              Independent Client Acquisition
            </div>
            <p className="text-slate-600 leading-relaxed">
              Source businesses directly for DAKH digital services. Share qualified requirements with DAKH management for official quotation, scoping, and project onboarding.
            </p>
          </div>
        </div>

        {/* Services Covered */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          {[
            { icon: Laptop, title: 'Website Development', desc: 'Business websites, landing pages, portals, and e-commerce builds.' },
            { icon: Smartphone, title: 'Mobile App Development', desc: 'Android and cross-platform business applications.' },
            { icon: Code2, title: 'Software Development', desc: 'Custom web software, dashboards, CRM, and automation tools.' }
          ].map((svc) => (
            <div key={svc.title} className="p-3.5 rounded-xl bg-white border border-slate-200/90">
              <svc.icon className="w-4 h-4 text-purple-700 mb-1.5" />
              <div className="font-bold text-slate-900">{svc.title}</div>
              <p className="text-[11px] text-slate-600 mt-0.5">{svc.desc}</p>
            </div>
          ))}
        </div>

        {/* Commission Policy & Illustrative Examples */}
        <div className="space-y-2.5">
          <div className="p-3.5 rounded-xl bg-purple-50/70 border border-purple-200/80 text-xs text-purple-950">
            <strong>Sales Commission Policy:</strong> Eligible partners may earn{' '}
            <strong>15%–25% commission</strong> on successful client acquisition, strictly subject to DAKH management approval, agreed project scope, and verified client payment. Earnings are performance-based and not guaranteed.
          </div>

          <div className="overflow-x-auto border border-slate-200/90 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500">
                  <th className="py-2.5 px-3.5">Illustrative Project Type</th>
                  <th className="py-2.5 px-3.5 text-right">Verified Project Value</th>
                  <th className="py-2.5 px-3.5 text-right">At 15%</th>
                  <th className="py-2.5 px-3.5 text-right">At 25%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {salesExamples.map((ex) => (
                  <tr key={ex.service}>
                    <td className="py-2.5 px-3.5 font-bold text-slate-900">{ex.service}</td>
                    <td className="py-2.5 px-3.5 text-right text-slate-700">{ex.value}</td>
                    <td className="py-2.5 px-3.5 text-right font-semibold text-purple-800">{ex.low}</td>
                    <td className="py-2.5 px-3.5 text-right font-extrabold text-emerald-700">{ex.high}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-500">
            Note: Figures above are illustrative calculation examples only. Final commission percentage is confirmed by DAKH Management per approved client deal.
          </p>
        </div>
      </AccordionCard>

      {/* 4. PERFORMANCE & MONITORING */}
      <AccordionCard
        id="monitoring"
        isOpen={openSections.monitoring}
        onToggle={toggleSection}
        icon={BarChart3}
        title="Performance & Monitoring"
        subtitle="How referrals, sales activity, follow-ups, team contributions, and promotion eligibility are tracked."
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {monitoringPillars.map((item) => (
            <div key={item.title} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
              <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                <item.icon className="w-3.5 h-3.5 text-purple-700 shrink-0" />
                {item.title}
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </AccordionCard>

      {/* 5. HELP & SUPPORT */}
      <AccordionCard
        id="support"
        isOpen={openSections.support}
        onToggle={toggleSection}
        icon={LifeBuoy}
        title="Help & Support Policies"
        subtitle="Payout rules, missing referral claim window, and direct DAKH Partner Support contact."
      >
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2.5 text-xs sm:text-sm">
          <div className="font-extrabold text-slate-900">Commission, Payout &amp; Claim Policy</div>
          <ul className="list-disc pl-5 space-y-1.5 text-slate-600 text-xs">
            <li>Direct referral on verified ₹399 internship: ₹100 to Growth Partner.</li>
            <li>Team referral on verified ₹399 internship: ₹70 to Growth Associate + ₹30 to Growth Partner (combined cap ₹100).</li>
            <li>No commission is paid for recruiting members or creating teams; commissions are credited only after payment verification.</li>
            <li>Minimum withdrawal is ₹100, settled weekly via manual UPI transfer after Admin verification.</li>
            <li>Missing referral claims must be submitted within 24 hours of student registration via Growth Hub.</li>
          </ul>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500">
            Need assistance with referral tracking, weekly UPI payouts, Sales Hub leads, or approvals?
          </p>
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shrink-0 transition-colors"
          >
            Chat with Partner Support ({supportDisplay})
            <ExternalLink className="w-4 h-4" />
          </a>
        </div>
      </AccordionCard>
    </div>
  );
};

export default WorkspacePartnerHandbook;
