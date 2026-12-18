import { supabaseAdmin } from './supabaseServer.js';
import { sendEmailWithRetry } from './resend.js';
import { 
  getRegistrationAckEmailHtml, 
  getPaymentApprovalEmailHtml,
  getProjectSubmissionReminderEmailHtml,
  getCertificateDeliveryEmailHtml
} from './emailTemplates.js';
import { generateOfferLetterPdf } from './pdfGenerator.js';
import { generateCertificatePdf } from './certificatePdfGenerator.js';
import { toKolkataYMD } from './certificateUtils.js';

/**
 * Reliably ensures a Supabase Auth user exists for a student with the exact emailed password
 * and confirmed email. Paginates listUsers if the account already exists, checks every error,
 * and never silently sends an email for an un-provisioned or mismatched Auth account.
 */
async function syncStudentAuthAccount({ email, password, existingAuthId = null }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !password) {
    throw new Error('Cannot provision student Auth account without email and password.');
  }

  // 1. If we already have an auth_id, try updating it and verify no error was returned
  if (existingAuthId) {
    const { data: updData, error: updErr } = await supabaseAdmin.auth.admin.updateUserById(
      existingAuthId,
      {
        email: cleanEmail,
        password,
        email_confirm: true
      }
    );
    if (!updErr && updData?.user?.id) {
      return updData.user.id;
    }
    console.warn(`[outboxProcessor] Existing auth_id ${existingAuthId} update failed (${updErr?.message}); falling back to create/lookup.`);
  }

  // 2. Try creating a fresh Auth user
  const { data: createdAuth, error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email: cleanEmail,
    password,
    email_confirm: true
  });
  if (!createErr && createdAuth?.user?.id) {
    return createdAuth.user.id;
  }

  // 3. Account likely already exists by email — paginate listUsers cleanly to locate & update password
  for (let page = 1; page <= 10; page++) {
    const { data: listData, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
      page,
      perPage: 1000
    });
    if (listErr) break;
    const users = listData?.users || [];
    const existingAuth = users.find((u) => (u.email || '').trim().toLowerCase() === cleanEmail);
    if (existingAuth?.id) {
      const { data: syncData, error: syncErr } = await supabaseAdmin.auth.admin.updateUserById(
        existingAuth.id,
        {
          email: cleanEmail,
          password,
          email_confirm: true
        }
      );
      if (syncErr || !syncData?.user?.id) {
        throw new Error(`Failed to sync password for existing Auth user ${cleanEmail}: ${syncErr?.message || 'unknown error'}`);
      }
      return syncData.user.id;
    }
    if (users.length < 1000) break;
  }

  throw new Error(`Unable to provision or locate Supabase Auth user for ${cleanEmail}: ${createErr?.message || 'unknown error'}`);
}

/**
 * Determine whether Portal Login Credentials should be sent for a registration
 * based on any applied `[Coupon: CODE]` in `planName` and the Admin coupon config.
 */
async function shouldSendCredentialsForPayload(payload) {
  if (payload?.sendCredentials === false) return false;
  const planText = String(payload?.planName || '');
  const match = planText.match(/\[Coupon:\s*([A-Z0-9_-]+)\]/i);
  if (!match) return true;
  const couponCode = match[1].trim().toUpperCase();
  try {
    const { data } = await supabaseAdmin
      .from('lms_announcements')
      .select('message')
      .eq('target_audience', 'SYSTEM_PRICING_CONFIG')
      .eq('target_value', 'pricing_coupons_v1')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data?.message) {
      const cfg = JSON.parse(data.message);
      const found = (cfg?.coupons || []).find(
        (c) => String(c.code || '').trim().toUpperCase() === couponCode
      );
      if (found && found.sendCredentials === false) {
        return false;
      }
    }
  } catch (err) {
    console.warn('[Email Dispatch] Coupon credential check warning:', err.message);
  }
  return true;
}

/**
 * Direct Internal Dispatcher
 * Directly queries pending/failed jobs AND due scheduled jobs (todayIST >= scheduledForYmd)
 * in email_outbox and dispatches them through Resend.
 */
export async function processOutboxJobsInternal(limit = 10) {
  const results = {
    processed: 0,
    succeeded: 0,
    failed: 0,
    skippedScheduled: 0,
    errors: []
  };

  const todayYmd = toKolkataYMD(new Date());

  const { data: immediateJobs, error: fetchErr } = await supabaseAdmin
    .from('email_outbox')
    .select('*')
    .in('status', ['pending', 'failed'])
    .lt('attempts', 5)
    .order('created_at', { ascending: true })
    .limit(limit);

  if (fetchErr) {
    console.error('Error fetching email jobs:', fetchErr);
    throw fetchErr;
  }

  // Separately query scheduled jobs so future-dated certificates never starve immediate pending emails
  let dueScheduledJobs = [];
  try {
    const { data: scheduledJobs } = await supabaseAdmin
      .from('email_outbox')
      .select('*')
      .eq('status', 'scheduled')
      .lt('attempts', 5)
      .order('created_at', { ascending: true })
      .limit(50);

    if (scheduledJobs && scheduledJobs.length > 0) {
      for (const sJob of scheduledJobs) {
        const scheduledYmd = sJob?.payload?.scheduledForYmd || toKolkataYMD(sJob?.payload?.endDate);
        if (!scheduledYmd || todayYmd >= scheduledYmd) {
          dueScheduledJobs.push(sJob);
        } else {
          results.skippedScheduled++;
        }
      }
    }
  } catch (schedErr) {
    console.warn('[Email Dispatch] Scheduled job lookup warning:', schedErr.message);
  }

  const jobs = [...(immediateJobs || []), ...dueScheduledJobs];

  if (jobs.length === 0) {
    return results;
  }

  for (const job of jobs) {
    const payload = job.payload || {};

    // Safety guard: NEVER dispatch a scheduled certificate before its completion date (IST)
    if (
      job.event_type === 'CERTIFICATE_DISPATCH' &&
      payload.scheduledForYmd &&
      todayYmd < payload.scheduledForYmd
    ) {
      results.skippedScheduled++;
      continue;
    }

    results.processed++;

    try {
      await supabaseAdmin.from('email_outbox').update({
        status: 'processing',
        attempts: (job.attempts || 0) + 1,
        last_attempt_at: new Date().toISOString()
      }).eq('id', job.id);

      if (job.event_type === 'REGISTRATION_ACK') {
        console.log(`[Email Dispatch] Processing Stage 1 REGISTRATION_ACK for job ${job.id}`);
        const html = getRegistrationAckEmailHtml({
          fullName: payload.fullName,
          domain: payload.domain,
          planName: payload.planName,
          planPrice: payload.planPrice,
          utrNumber: payload.utrNumber,
          registrationId: job.registration_id
        });

        const emailResult = await sendEmailWithRetry({
          to: payload.email,
          subject: `Thank You for Registering | DAKH EDU SOLUTIONS`,
          html,
          attachments: [],
          idempotencyKey: `ack-${job.id}`
        });

        await supabaseAdmin.from('email_outbox').update({
          status: 'sent',
          provider_id: emailResult.id,
          processed_at: new Date().toISOString()
        }).eq('id', job.id);

        if (job.registration_id) {
          await supabaseAdmin.from('registrations').update({
            reg_email_status: 'sent',
            reg_email_sent_at: new Date().toISOString(),
            reg_email_provider_id: emailResult.id
          }).eq('id', job.registration_id);
        }

        results.succeeded++;

      } else if (job.event_type === 'PAYMENT_APPROVED') {
        console.log(`[Email Dispatch] Processing Stage 2 PAYMENT_APPROVED for job ${job.id}`);

        const includeCredentials = await shouldSendCredentialsForPayload(payload);

        // 1. Resolve student credentials from students table (skip credential provisioning when coupon disables credentials)
        let internNumber = payload.internNumber;
        let studentPassword = includeCredentials ? (payload.password || payload.tempPassword) : null;

        if (includeCredentials) {
          let sData = null;
          try {
            if (job.registration_id) {
              const { data } = await supabaseAdmin
                .from('students')
                .select('*')
                .eq('registration_id', job.registration_id)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();
              if (data) sData = data;
            }
            if (!sData && internNumber) {
              const { data } = await supabaseAdmin
                .from('students')
                .select('*')
                .ilike('intern_number', internNumber.trim())
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();
              if (data) sData = data;
            }
            if (!sData && payload.email) {
              const { data } = await supabaseAdmin
                .from('students')
                .select('*')
                .ilike('email', payload.email.trim())
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();
              if (data) sData = data;
            }
          } catch (sErr) {
            console.warn('Student record lookup error:', sErr.message);
          }

          if (sData?.intern_number && !internNumber) {
            internNumber = sData.intern_number;
          }

          // Preserve provided/existing password if present, otherwise generate a fresh temporary password
          studentPassword =
            sData?.password ||
            studentPassword ||
            `Dakh@${Math.floor(1000 + Math.random() * 9000)}abc`;

          // Guarantee Supabase Auth account is created/updated with the EXACT password before emailing!
          const authEmail = (payload.email || sData?.email || '').trim().toLowerCase();
          const syncedAuthId = await syncStudentAuthAccount({
            email: authEmail,
            password: studentPassword,
            existingAuthId: sData?.auth_id || null
          });

          if (sData) {
            await supabaseAdmin
              .from('students')
              .update({
                auth_id: syncedAuthId,
                registration_id: sData.registration_id || job.registration_id || null,
                intern_number: internNumber || sData.intern_number || null,
                email: authEmail || sData.email,
                password: null,
                status: sData.status === 'Suspended' ? 'Suspended' : 'Active'
              })
              .eq('id', sData.id);
          } else {
            const { error: insErr } = await supabaseAdmin.from('students').insert([{
              auth_id: syncedAuthId,
              registration_id: job.registration_id || null,
              full_name: payload.fullName || 'Student',
              email: authEmail,
              intern_number: internNumber,
              domain: payload.domain,
              duration: payload.internshipDuration,
              start_date: payload.startDate || null,
              end_date: payload.endDate || null,
              password: null,
              status: 'Active'
            }]);
            if (insErr) {
              console.warn('Auto provision student warning:', insErr.message);
            }
          }
        }

        // Generate Official 2-Page Offer Letter PDF from AcroForm Template
        const pdfBuffer = await generateOfferLetterPdf({
          fullName: payload.fullName,
          internNumber: internNumber || payload.internNumber,
          college: payload.college,
          department: payload.department,
          domain: payload.domain,
          mode: payload.mode || 'Online',
          internshipDuration: payload.internshipDuration || (payload.startDate && payload.endDate ? `${payload.startDate} to ${payload.endDate}` : '30 Days'),
          startDate: payload.startDate || null,
          endDate: payload.endDate || null,
          dateOfApplication: payload.dateOfApplication || job.created_at || new Date(),
          issueDate: payload.issueDate || new Date()
        });

        const html = getPaymentApprovalEmailHtml({
          fullName: payload.fullName,
          domain: payload.domain,
          internNumber: internNumber || payload.internNumber,
          loginEmail: payload.email,
          password: studentPassword,
          includeCredentials
        });

        const safeName = (payload.fullName || 'Student').replace(/[^a-zA-Z0-9]/g, '_');
        const emailResult = await sendEmailWithRetry({
          to: payload.email,
          subject: `🎉 Payment Approved & Official Offer Letter – DAKH EDU SOLUTIONS`,
          html,
          attachments: [
            {
              filename: `DAKH_Offer_Letter_${safeName}.pdf`,
              content: pdfBuffer.toString('base64')
            }
          ],
          idempotencyKey: `approval-${job.id}`
        });

        await supabaseAdmin.from('email_outbox').update({
          status: 'sent',
          provider_id: emailResult.id,
          processed_at: new Date().toISOString()
        }).eq('id', job.id);

        if (job.registration_id) {
          const approvalSentIso = payload.issueDate
            ? (isNaN(new Date(payload.issueDate).getTime()) ? new Date().toISOString() : new Date(payload.issueDate).toISOString())
            : new Date().toISOString();
          await supabaseAdmin.from('registrations').update({
            approval_email_status: 'sent',
            approval_email_sent_at: approvalSentIso,
            approval_email_provider_id: emailResult.id
          }).eq('id', job.registration_id);
        }

        results.succeeded++;

      } else if (job.event_type === 'PROJECT_REMINDER') {
        console.log(`[Email Dispatch] Processing Stage 3 PROJECT_REMINDER for job ${job.id}`);
        const html = getProjectSubmissionReminderEmailHtml({
          fullName: payload.fullName,
          internNumber: payload.internNumber,
          domain: payload.domain,
          endDate: payload.endDate
        });

        const emailResult = await sendEmailWithRetry({
          to: payload.email,
          subject: `Action Required: Internship Project Submission – DAKH EDU SOLUTIONS`,
          html,
          attachments: [],
          idempotencyKey: `reminder-${job.id}`
        });

        await supabaseAdmin.from('email_outbox').update({
          status: 'sent',
          provider_id: emailResult.id,
          processed_at: new Date().toISOString()
        }).eq('id', job.id);

        if (job.registration_id) {
          await supabaseAdmin.from('registrations').update({
            reminder_email_status: 'sent',
            reminder_email_sent_at: new Date().toISOString()
          }).eq('id', job.registration_id);
        }

        results.succeeded++;

      } else if (job.event_type === 'CERTIFICATE_DISPATCH') {
        console.log(`[Email Dispatch] Processing Stage 4 CERTIFICATE_DISPATCH for job ${job.id}`);

        const certType = payload.certificateType === 'participation' ? 'participation' : 'completion';
        const isParticipation = certType === 'participation';
        let resolvedCertificateLink = payload.certificateLink || '';
        let resolvedCertificateId = null;
        const attachments = [];

        if (payload.pdfBase64) {
          const safeName = (payload.fullName || 'Student').replace(/[^a-zA-Z0-9]/g, '_');
          attachments.push({
            filename: `${isParticipation ? 'DAKH_Training_Participation_Certificate' : 'DAKH_Certificate'}_${safeName}.pdf`,
            content: payload.pdfBase64
          });
        } else {
          // Dynamically generate Official 2-Page Certificate PDF (Template A or Template B) + Signed QR Code
          const certResult = await generateCertificatePdf({
            certificateType: certType,
            fullName: payload.fullName,
            internNumber: payload.internNumber,
            college: payload.college || 'Verified Institution',
            domain: payload.domain,
            mode: payload.mode || 'Online',
            internshipDuration: payload.internshipDuration || (payload.startDate && payload.endDate ? `${payload.startDate} to ${payload.endDate}` : '30 Days'),
            startDate: payload.startDate || null,
            endDate: payload.endDate || null,
            projectTitle: isParticipation ? '' : (payload.projectTitle || `${payload.domain || 'Internship'} Capstone Project`),
            issueDate: payload.issueDate || new Date(),
            registrationId: job.registration_id || null
          });

          resolvedCertificateId = certResult.certificateId;
          resolvedCertificateLink = certResult.verificationUrl;

          const safeName = (payload.fullName || 'Student').replace(/[^a-zA-Z0-9]/g, '_');
          attachments.push({
            filename: `${isParticipation ? 'DAKH_Training_Participation_Certificate' : 'DAKH_Internship_Certificate'}_${safeName}.pdf`,
            content: certResult.pdfBuffer.toString('base64')
          });
        }

        const html = getCertificateDeliveryEmailHtml({
          fullName: payload.fullName,
          internNumber: payload.internNumber,
          certificateId: resolvedCertificateId,
          certificateType: certType,
          upgradedFromParticipation: Boolean(payload.upgradedFromParticipation),
          domain: payload.domain,
          certificateLink: resolvedCertificateLink
        });

        const emailSubject = isParticipation
          ? `🎉 Official Internship Participation Certificate – DAKH EDU SOLUTIONS`
          : payload.upgradedFromParticipation
            ? `🎉 Upgraded Official Internship Completion Certificate – DAKH EDU SOLUTIONS`
            : `🎉 Official Internship Completion Certificate – DAKH EDU SOLUTIONS`;

        const emailResult = await sendEmailWithRetry({
          to: payload.email,
          subject: emailSubject,
          html,
          attachments,
          idempotencyKey: `cert-${job.id}`
        });

        await supabaseAdmin.from('email_outbox').update({
          status: 'sent',
          provider_id: emailResult.id,
          processed_at: new Date().toISOString()
        }).eq('id', job.id);

        if (job.registration_id) {
          const certSentIso = payload.issueDate
            ? (isNaN(new Date(payload.issueDate).getTime()) ? new Date().toISOString() : new Date(payload.issueDate).toISOString())
            : new Date().toISOString();
          await supabaseAdmin.from('registrations').update({
            cert_email_status: 'sent',
            cert_email_sent_at: certSentIso
          }).eq('id', job.registration_id);

          if (!isParticipation) {
            await supabaseAdmin.from('students').update({
              status: 'Completed',
              ...(payload.projectTitle ? { selected_project: payload.projectTitle } : {})
            }).eq('registration_id', job.registration_id);
          }
        }

        results.succeeded++;
      }
    } catch (err) {
      console.error(`Failed job ${job.id}:`, err);
      results.failed++;
      results.errors.push({ jobId: job.id, error: err.message });

      await supabaseAdmin.from('email_outbox').update({
        status: 'failed',
        last_error: err.message,
        last_attempt_at: new Date().toISOString()
      }).eq('id', job.id);
    }
  }

  return results;
}
