import { useEffect } from 'react';
import { Routes, Route, useLocation } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import Lenis from '@studio-freight/lenis';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import CustomCursor from './components/CustomCursor';

// Page Imports (will create these next)
import Home from './pages/Home';
import Internship from './pages/Internship';
import Services from './pages/Services';
import Collaborations from './pages/Collaborations';
import About from './pages/About';
import Contact from './pages/Contact';
import ApplyInternship from './pages/ApplyInternship';
import PrivacyPolicy from './pages/PrivacyPolicy';
import VerifyCertificate from './pages/VerifyCertificate';

// Admin Pages
import AdminLogin from './pages/AdminLogin';
import AdminDashboard from './pages/AdminDashboard';

// Student Pages
import StudentLogin from './pages/StudentLogin';
import StudentDashboard from './pages/StudentDashboard';

// Workspace / Team Portal
import WorkspaceLogin from './pages/WorkspaceLogin';
import WorkspaceHome from './pages/WorkspaceHome';
import WorkspaceAdmin from './pages/WorkspaceAdmin';

function App() {
  const location = useLocation();
  const isNoNavRoute =
    location.pathname.startsWith('/admin') ||
    location.pathname.startsWith('/student') ||
    location.pathname.startsWith('/workspace');

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  useEffect(() => {
    const lenis = new Lenis({
      lerp: 0.05,
      wheelMultiplier: 1,
      smoothWheel: true,
      smoothTouch: false,
    });

    function raf(time) {
      lenis.raf(time);
      requestAnimationFrame(raf);
    }

    requestAnimationFrame(raf);

    return () => {
      lenis.destroy();
    };
  }, []);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[var(--color-brand-bg)] text-[var(--color-brand-text-primary)]">
      <CustomCursor />
      {!isNoNavRoute && <Navbar />}
      
      {/* Main Content Area */}
      <main className="flex-grow">
        <AnimatePresence mode="wait">
          <Routes location={location} key={location.pathname}>
            <Route path="/" element={<Home />} />
            <Route path="/internship" element={<Internship />} />
            <Route path="/services" element={<Services />} />
            <Route path="/collaborations" element={<Collaborations />} />
            <Route path="/about" element={<About />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/apply-internship" element={<ApplyInternship />} />
            <Route path="/privacy-policy" element={<PrivacyPolicy />} />
            <Route path="/verify" element={<VerifyCertificate />} />
            <Route path="/verify/:id" element={<VerifyCertificate />} />

            
            {/* Admin Routes */}
            <Route path="/admin/login" element={<AdminLogin />} />
            <Route path="/admin/dashboard" element={<AdminDashboard />} />

            {/* Student Routes */}
            <Route path="/student/login" element={<StudentLogin />} />
            <Route path="/student/dashboard" element={<StudentDashboard />} />

            {/* Workspace / Team Portal */}
            <Route path="/workspace" element={<WorkspaceLogin />} />
            <Route path="/workspace/login" element={<WorkspaceLogin />} />
            <Route path="/workspace/home" element={<WorkspaceHome />} />
            <Route path="/workspace/admin" element={<WorkspaceAdmin />} />
            <Route path="/workspace/admin/partner/:partnerId" element={<WorkspaceAdmin />} />
          </Routes>
        </AnimatePresence>
      </main>

      {!isNoNavRoute && <Footer />}
    </div>
  );
}

export default App;
