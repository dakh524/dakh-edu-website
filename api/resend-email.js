import { supabaseAdmin } from './_lib/supabaseServer.js';
import { processOutboxJobsInternal } from './_lib/outboxProcessor.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  // 1. Authorize Admin
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Unauthorized: missing authorization header' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(token);
    const allowedAdmins = [
      process.env.VITE_ADMIN_EMAIL, 
      'ceo@dakhedusolutions.in',
      'dakhedusolution@gmail.com',
      'admin@dakhedusolutions.in'
    ].filter(Boolean);

    let isAllowed = !authErr && user && allowedAdmins.includes(user.email);
    if (!isAllowed && user) {
      const { data: tm } = await supabaseAdmin
        .from('team_members')
        .select('role')
        .eq('email', user.email)
        .maybeSingle();
      if (tm && ['admin', 'ceo', 'superadmin'].includes(tm.role?.toLowerCase())) {
        isAllowed = true;
      }
    }

    if (!isAllowed) {
      console.warn('Unauthorized admin attempt:', user?.email);
      return res.status(403).json({ success: false, error: `Forbidden: Admin access required for user ${user?.email || 'unauthenticated'}` });
    }

    const {
      registrationId,
      logId,
      email,
      fullName,
      eventType,
      certificateLink,
      pdfBase64,
      projectTitle,
      issueDate,
      dateOfApplication,
      college,
      department,
      domain,
      mode,
      internshipDuration,
      startDate,
      endDate,
      internNumber
    } = req.body;

    let targetReg = null;
    let outboxJob = null;

    if (logId) {
      const { data: job } = await supabaseAdmin
        .from('email_outbox')
        .select('*')
        .eq('id', logId)
        .maybeSingle();
      if (job) outboxJob = job;
    }

    if (registrationId) {
      const { data: r } = await supabaseAdmin
        .from('registrations')
        .select('*')
        .eq('id', registrationId)
        .maybeSingle();
      if (r) targetReg = r;
    } else if (outboxJob) {
      if (outboxJob.registration_id) {
        const { data: r } = await supabaseAdmin
          .from('registrations')
          .select('*')
          .eq('id', outboxJob.registration_id)
          .maybeSingle();
        if (r) targetReg = r;
      }
      if (!targetReg && outboxJob.payload?.email) {
        const { data: r } = await supabaseAdmin
          .from('registrations')
          .select('*')
          .eq('email', outboxJob.payload.email.trim().toLowerCase())
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (r) targetReg = r;
      }
    }

    // 2. Prepare payload
    const finalEmail = targetReg?.email || outboxJob?.payload?.email || email;
    const finalName = targetReg?.full_name || outboxJob?.payload?.fullName || fullName || 'Student';
    const finalRegId = targetReg?.id || outboxJob?.registration_id || registrationId;

    if (!finalEmail) {
      return res.status(400).json({ success: false, error: 'Recipient email could not be resolved' });
    }

    const duration = targetReg?.internship_duration || (targetReg?.start_date && targetReg?.end_date ? `${targetReg.start_date} to ${targetReg.end_date}` : '30 Days');

    // Check students table for intern number, selected project, and existing password
    let studentInternNumber = targetReg?.intern_number || outboxJob?.payload?.internNumber || null;
    let studentPassword = outboxJob?.payload?.password || null;
    let studentProjectTitle = projectTitle || outboxJob?.payload?.projectTitle || null;
    try {
      let sq = supabaseAdmin.from('students').select('intern_number, password, selected_project');
      if (finalRegId) {
        sq = sq.eq('registration_id', finalRegId);
      } else if (finalEmail) {
        sq = sq.ilike('email', finalEmail.trim());
      }
      const { data: sMatch } = await sq.order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (sMatch) {
        if (sMatch.intern_number) studentInternNumber = sMatch.intern_number;
        if (sMatch.password) studentPassword = sMatch.password;
        if (!studentProjectTitle && sMatch.selected_project) studentProjectTitle = sMatch.selected_project;
      }
    } catch (e) {
      console.warn('Could not query students in resend-email:', e.message);
    }

    const payload = {
      fullName: fullName || finalName,
      email: finalEmail,
      domain: domain || targetReg?.domain || outboxJob?.payload?.domain || 'Internship Domain',
      planName: targetReg?.plan_name || outboxJob?.payload?.planName || 'Internship Program',
      planPrice: targetReg?.plan_price || outboxJob?.payload?.planPrice || 'Free',
      utrNumber: targetReg?.utr_number || outboxJob?.payload?.utrNumber || 'PENDING',
      internNumber: internNumber || studentInternNumber || 'DES/INT/2026/001',
      password: studentPassword || null,
      college: college || targetReg?.college || outboxJob?.payload?.college || '',
      department: department || targetReg?.department || outboxJob?.payload?.department || '',
      mode: mode || targetReg?.mode || outboxJob?.payload?.mode || 'Online',
      internshipDuration: internshipDuration || duration,
      startDate: startDate !== undefined ? startDate : (targetReg?.start_date || outboxJob?.payload?.startDate || ''),
      endDate: endDate !== undefined ? endDate : (targetReg?.end_date || outboxJob?.payload?.endDate || ''),
      dateOfApplication: dateOfApplication || targetReg?.created_at || outboxJob?.payload?.dateOfApplication || new Date().toISOString(),
      issueDate: issueDate || outboxJob?.payload?.issueDate || null,
      projectTitle: studentProjectTitle || `${domain || targetReg?.domain || 'Internship'} Capstone Project`,
      certificateLink: certificateLink || outboxJob?.payload?.certificateLink || '',
      pdfBase64: pdfBase64 || outboxJob?.payload?.pdfBase64 || null
    };

    const targetEventType = eventType || 'REGISTRATION_ACK';

    // 3. Clear existing job if we have registrationId or logId
    if (finalRegId) {
      await supabaseAdmin
        .from('email_outbox')
        .delete()
        .eq('registration_id', finalRegId)
        .eq('event_type', targetEventType);
    } else if (logId) {
      await supabaseAdmin
        .from('email_outbox')
        .delete()
        .eq('id', logId);
    }

    // 4. Insert fresh job
    const { data: newJob, error: insertErr } = await supabaseAdmin
      .from('email_outbox')
      .insert({
        registration_id: finalRegId || null,
        event_type: targetEventType,
        payload,
        status: 'pending'
      })
      .select('id')
      .single();

    if (insertErr) {
      return res.status(500).json({ success: false, error: insertErr.message });
    }

    // 5. Directly process outbox job in-process (synchronously dispatches email via Resend)
    const dispatchResults = await processOutboxJobsInternal(5);

    return res.status(200).json({
      success: true,
      jobId: newJob?.id,
      dispatchResults
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}
