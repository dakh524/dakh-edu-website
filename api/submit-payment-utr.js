import { supabaseAdmin } from './_lib/supabaseServer.js';
import {
  checkRateLimit,
  getClientIp,
  constantTimeEqual
} from './_lib/securityUtils.js';

async function handleStudentLogin(req, res) {
  const { identifier = '', password = '' } = req.body || {};
  const cleanId = typeof identifier === 'string' ? identifier.trim() : '';
  const cleanPassword = typeof password === 'string' ? password.trim() : '';

  if (!cleanId || !cleanPassword) {
    return res.status(400).json({ error: 'Please enter both Login ID / Email and Password.' });
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(`student-login:${ip}:${cleanId.toLowerCase()}`, 10, 60_000);
  if (!rl.allowed) {
    return res.status(429).json({
      error: `Too many login attempts. Please wait ${rl.retryAfterSec} seconds and try again.`
    });
  }

  try {
    // 1. Resolve student record server-side (supports Intern ID or Email)
    let studentMatch = null;
    if (cleanId.includes('@')) {
      const { data } = await supabaseAdmin
        .from('students')
        .select('id, auth_id, registration_id, full_name, email, intern_number, domain, status, end_date, password')
        .ilike('email', cleanId.toLowerCase())
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      studentMatch = data;
    } else {
      const { data } = await supabaseAdmin
        .from('students')
        .select('id, auth_id, registration_id, full_name, email, intern_number, domain, status, end_date, password')
        .ilike('intern_number', cleanId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      studentMatch = data;
    }

    if (!studentMatch || !studentMatch.email) {
      return res.status(401).json({ error: 'Invalid Login ID / Email or Password.' });
    }

    if (studentMatch.status === 'Suspended') {
      return res.status(403).json({
        error: 'Your internship access has been revoked or expired. Please contact support.'
      });
    }

    if (studentMatch.status === 'Completed' && !studentMatch.auth_id) {
      return res.status(403).json({
        error: 'Your internship is completed and portal access has been archived. You can download and verify your certificate anytime on the Internship page.'
      });
    }

    if (studentMatch.end_date && new Date() > new Date(studentMatch.end_date)) {
      return res.status(403).json({
        error: 'Your internship access has automatically expired. Please contact DAKH Edu Solutions.'
      });
    }

    // 2. Verify password via Supabase Auth first, or fallback to legacy student.password
    let authSession = null;
    const { data: signInData, error: signInErr } = await supabaseAdmin.auth.signInWithPassword({
      email: studentMatch.email.trim().toLowerCase(),
      password: cleanPassword
    });

    if (!signInErr && signInData?.session) {
      authSession = signInData.session;
    } else if (studentMatch.password && constantTimeEqual(studentMatch.password, cleanPassword)) {
      // Verified against legacy stored password — seamlessly migrate to Supabase Auth & clear plaintext!
      let targetAuthId = studentMatch.auth_id || null;

      if (targetAuthId) {
        await supabaseAdmin.auth.admin.updateUserById(targetAuthId, {
          password: cleanPassword,
          email_confirm: true
        });
      } else {
        const { data: createdAuth, error: createAuthErr } = await supabaseAdmin.auth.admin.createUser({
          email: studentMatch.email.trim().toLowerCase(),
          password: cleanPassword,
          email_confirm: true
        });
        if (!createAuthErr && createdAuth?.user?.id) {
          targetAuthId = createdAuth.user.id;
        } else {
          // User may already exist in auth.users by email — locate and update password
          const { data: listData } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 });
          const existingAuth = (listData?.users || []).find(
            (u) => u.email?.toLowerCase() === studentMatch.email.trim().toLowerCase()
          );
          if (existingAuth?.id) {
            targetAuthId = existingAuth.id;
            await supabaseAdmin.auth.admin.updateUserById(targetAuthId, {
              password: cleanPassword,
              email_confirm: true
            });
          }
        }
      }

      const { data: migratedSignIn } = await supabaseAdmin.auth.signInWithPassword({
        email: studentMatch.email.trim().toLowerCase(),
        password: cleanPassword
      });
      if (migratedSignIn?.session) {
        authSession = migratedSignIn.session;
      }

      if (targetAuthId) {
        await supabaseAdmin
          .from('students')
          .update({ auth_id: targetAuthId, password: null })
          .eq('id', studentMatch.id);
      }
    }

    if (!authSession) {
      return res.status(401).json({ error: 'Invalid Login ID / Email or Password.' });
    }

    // Ensure auth_id is linked & clear any remaining plaintext password
    if (!studentMatch.auth_id || studentMatch.password) {
      await supabaseAdmin
        .from('students')
        .update({
          auth_id: authSession.user.id,
          password: null
        })
        .eq('id', studentMatch.id);
    }

    return res.status(200).json({
      success: true,
      session: {
        access_token: authSession.access_token,
        refresh_token: authSession.refresh_token
      }
    });
  } catch (err) {
    console.error('[student_login] Error:', err);
    return res.status(500).json({ error: 'Authentication service error. Please try again.' });
  }
}

async function handleGrowthPartnerRegister(req, res) {
  const { fullName = '', college = '', phone = '', email = '', password = '' } = req.body || {};
  const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
  const cleanCollege = typeof college === 'string' ? college.trim() : '';
  const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
  const phoneDigits = cleanPhone.replace(/\D/g, '');
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const cleanPassword = typeof password === 'string' ? password : '';

  if (!cleanName) return res.status(400).json({ error: 'Please enter your full name.' });
  if (!cleanCollege) return res.status(400).json({ error: 'Please enter your college or institution.' });
  if (phoneDigits.length < 10) return res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'Please enter a valid Gmail address.' });
  }
  if (cleanPassword.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  const rl = checkRateLimit(`gp-register:${getClientIp(req)}`, 8, 60_000);
  if (!rl.allowed) {
    return res.status(429).json({
      error: `Too many registration attempts. Please retry in ${rl.retryAfterSec}s.`
    });
  }

  // Prevent registering with protected admin emails
  const protectedAdmins = [
    process.env.VITE_ADMIN_EMAIL,
    'ceo@dakhedusolutions.in',
    'dakhedusolution@gmail.com',
    'admin@dakhedusolutions.in'
  ]
    .filter(Boolean)
    .map((e) => e.trim().toLowerCase());
  if (protectedAdmins.includes(cleanEmail)) {
    return res.status(400).json({ error: 'This email address cannot be registered as a Growth Partner.' });
  }

  try {
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email: cleanEmail,
      password: cleanPassword,
      email_confirm: true,
      user_metadata: {
        full_name: cleanName,
        college: cleanCollege,
        phone: cleanPhone,
        role: 'growth_partner',
        partner_status: 'Pending',
        registered_at: new Date().toISOString()
      }
    });

    if (error) {
      if (/already|exists|registered/i.test(error.message || '')) {
        return res.status(409).json({
          error: 'An account with this Gmail already exists. Please sign in or contact +91 877 831 7180.'
        });
      }
      throw error;
    }

    return res.status(200).json({
      success: true,
      partner: {
        id: data.user?.id,
        fullName: cleanName,
        college: cleanCollege,
        phone: cleanPhone,
        email: cleanEmail,
        status: 'Pending'
      }
    });
  } catch (err) {
    console.error('[growth_partner_register] Error:', err);
    return res.status(500).json({ error: err.message || 'Registration failed. Please try again.' });
  }
}

/**
 * POST /api/submit-payment-utr
 *
 * Allows students who registered earlier without paying (or without UTR)
 * to submit their payment UTR against their existing registration.
 *
 * Rules:
 *  - Verifies registrationId and UTR number.
 *  - Strictly authorized via Supabase Auth JWT bearer token belonging to the student.
 *    Email addresses and UTRs alone NEVER serve as authorization.
 *  - Updates the SAME existing registration record:
 *      * utr_number = new UTR
 *      * payment_completed = true
 *      * status = 'Pending' (or Payment Verification Pending)
 *  - Does NOT create a duplicate registration record.
 *  - Does NOT send another thank-you / registration acknowledgement email.
 *  - The offer letter email is NOT sent here — it remains strictly tied to admin approval.
 *
 * Returns:
 *  200 { success: true, message: "Payment UTR submitted. Payment verification is now pending." }
 *  400 { error } — missing / invalid input
 *  401 { error } — unauthorized
 *  404 { error } — registration not found
 *  500 { error } — server error
 */
export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (req.body?.action === 'student_login') {
    return handleStudentLogin(req, res);
  }

  if (req.body?.action === 'growth_partner_register') {
    return handleGrowthPartnerRegister(req, res);
  }

  const rl = checkRateLimit(`utr:${getClientIp(req)}`, 15, 60_000);
  if (!rl.allowed) {
    return res.status(429).json({
      error: `Too many requests. Please retry in ${rl.retryAfterSec}s.`
    });
  }

  const { registrationId, utrNumber } = req.body || {};

  if (!registrationId || typeof registrationId !== 'string') {
    return res.status(400).json({ error: 'Missing or invalid registrationId' });
  }

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID_RE.test(registrationId)) {
    return res.status(400).json({ error: 'registrationId must be a valid UUID' });
  }

  if (!utrNumber || typeof utrNumber !== 'string' || !utrNumber.trim()) {
    return res.status(400).json({ error: 'Please provide a valid transaction reference / UTR number.' });
  }

  // Verify server configuration
  if (!process.env.SUPABASE_URL && !process.env.VITE_SUPABASE_URL) {
    return res.status(500).json({ error: 'Server configuration error: SUPABASE_URL is missing' });
  }
  if (!process.env.SUPABASE_SECRET_KEY && !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(500).json({ error: 'Server configuration error: SUPABASE_SECRET_KEY is missing' });
  }

  try {
    // 1. Fetch existing registration
    const { data: reg, error: fetchErr } = await supabaseAdmin
      .from('registrations')
      .select('id, email, full_name, status, utr_number, payment_completed')
      .eq('id', registrationId)
      .maybeSingle();

    if (fetchErr) {
      console.error('[submit-payment-utr] DB fetch error:', fetchErr);
      return res.status(500).json({ error: 'Database error while retrieving registration' });
    }

    if (!reg) {
      return res.status(404).json({ error: 'Registration not found' });
    }

    // 2. Strict Session Authorization
    // Email addresses and UTRs must NEVER serve as authorization.
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Authentication session required' });
    }

    const token = authHeader.split(' ')[1];
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);

    if (authError || !user || !user.email) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired authentication session' });
    }

    if (user.email.toLowerCase() !== reg.email.toLowerCase()) {
      return res.status(403).json({ error: 'Forbidden: You are not authorized to update this registration' });
    }

    // If registration is already approved, advise the student
    if (reg.status === 'Approved') {
      return res.status(200).json({
        success: true,
        alreadyApproved: true,
        message: 'This registration has already been verified and approved.'
      });
    }

    // 3. Update the SAME registration record (Payment verification pending)
    const cleanUtr = utrNumber.trim();
    const { data: updatedReg, error: updateErr } = await supabaseAdmin
      .from('registrations')
      .update({
        utr_number: cleanUtr,
        payment_completed: true,
        status: 'Pending' // Keeps in Pending for admin review
      })
      .eq('id', registrationId)
      .select()
      .single();

    if (updateErr) {
      console.error('[submit-payment-utr] Update error:', updateErr);
      return res.status(500).json({ error: 'Failed to update payment details' });
    }

    return res.status(200).json({
      success: true,
      message: 'Payment reference submitted successfully. Payment verification is now pending review.',
      registration: updatedReg
    });

  } catch (err) {
    console.error('[submit-payment-utr] Error:', err);
    return res.status(500).json({ error: err.message });
  }
}
