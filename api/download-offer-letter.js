import { generateOfferLetterPdf } from './_lib/pdfGenerator.js';
import { supabaseAdmin } from './_lib/supabaseServer.js';

async function isAdminUser(user) {
  if (!user) return false;
  const allowedAdmins = [
    process.env.VITE_ADMIN_EMAIL,
    'ceo@dakhedusolutions.in',
    'dakhedusolution@gmail.com',
    'admin@dakhedusolutions.in'
  ].filter(Boolean);

  if (allowedAdmins.includes(user.email)) return true;

  const { data: tm } = await supabaseAdmin
    .from('team_members')
    .select('role')
    .eq('email', user.email)
    .maybeSingle();

  return Boolean(tm && ['admin', 'ceo', 'superadmin'].includes(tm.role?.toLowerCase()));
}

/**
 * Resolve intern_number safely for database persistence:
 * - Converts blank/whitespace strings to NULL for Pending/unapproved students.
 * - Preserves existing intern_number for Approved students if override is blank.
 * - Never fabricates random IDs during edit/save.
 */
export function resolveInternNumberForSave({ existingInternNumber, existingStatus, overrideInternNumber }) {
  const existingClean =
    typeof existingInternNumber === 'string' && existingInternNumber.trim()
      ? existingInternNumber.trim()
      : null;

  if (overrideInternNumber === undefined) {
    return existingClean;
  }

  const overrideClean =
    typeof overrideInternNumber === 'string' && overrideInternNumber.trim()
      ? overrideInternNumber.trim()
      : null;

  if (overrideClean) {
    return overrideClean;
  }

  // Blank override: preserve existing ID if already approved, otherwise store NULL
  if (String(existingStatus || '').toLowerCase() === 'approved' && existingClean) {
    return existingClean;
  }

  return null;
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing or invalid Authorization header' });
    }

    const token = authHeader.split(' ')[1];
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !user) {
      return res.status(401).json({ error: 'Unauthorized: invalid token' });
    }

    const body = req.body || {};
    const regId = req.query.id || body.id || body.registrationId;
    if (!regId) {
      return res.status(400).json({ error: 'Missing registration id parameter' });
    }

    const { data: reg, error: regError } = await supabaseAdmin
      .from('registrations')
      .select('*')
      .eq('id', regId)
      .single();

    if (regError || !reg) {
      return res.status(404).json({ error: 'Registration not found' });
    }

    const userIsAdmin = await isAdminUser(user);
    const isOwner = Boolean(
      user.email &&
      reg.email &&
      user.email.trim().toLowerCase() === reg.email.trim().toLowerCase()
    );

    if (!userIsAdmin && !isOwner) {
      return res.status(403).json({
        error: 'Forbidden: You are not authorized to access this offer letter.'
      });
    }

    // Allow Admin overrides for live preview, custom Issue Date, and full field editing
    const overrides = userIsAdmin ? body : {};
    const resolvedFullName = (overrides.fullName ?? reg.full_name ?? '').trim();
    const resolvedDbInternNumber = resolveInternNumberForSave({
      existingInternNumber: reg.intern_number,
      existingStatus: reg.status,
      overrideInternNumber: overrides.internNumber
    });
    const resolvedInternNumberForPdf = resolvedDbInternNumber || 'PENDING';
    const resolvedCollege = (overrides.college ?? reg.college ?? '').trim();
    const resolvedDepartment = (overrides.department ?? reg.department ?? '').trim();
    const resolvedDomain = (overrides.domain ?? reg.domain ?? '').trim();
    const resolvedMode = (overrides.mode ?? reg.mode ?? 'Online').trim();
    const resolvedStartDate = overrides.startDate !== undefined ? (overrides.startDate || null) : (reg.start_date || null);
    const resolvedEndDate = overrides.endDate !== undefined ? (overrides.endDate || null) : (reg.end_date || null);
    const resolvedDuration = (
      overrides.internshipDuration ??
      reg.internship_duration ??
      (resolvedStartDate && resolvedEndDate ? `${resolvedStartDate} to ${resolvedEndDate}` : '30 Days')
    ).trim();
    const resolvedApplicationDate =
      overrides.dateOfApplication || req.query.dateOfApplication || reg.created_at || new Date();
    const resolvedIssueDate =
      overrides.issueDate || req.query.issueDate || reg.approval_email_sent_at || new Date();

    // Optional: Save Admin's edited fields back to registrations & students tables
    if (req.method === 'POST' && body.saveToDb && userIsAdmin) {
      const regUpdate = {
        full_name: resolvedFullName,
        intern_number: resolvedDbInternNumber,
        college: resolvedCollege,
        department: resolvedDepartment,
        domain: resolvedDomain,
        internship_duration: resolvedDuration,
        start_date: resolvedStartDate,
        end_date: resolvedEndDate
      };
      if (overrides.email !== undefined && String(overrides.email).trim()) {
        regUpdate.email = String(overrides.email).trim();
      }
      if (overrides.phone !== undefined) {
        regUpdate.phone = String(overrides.phone).trim();
      }
      if (overrides.yearOfStudy !== undefined) {
        regUpdate.year_of_study = String(overrides.yearOfStudy).trim();
      }
      if (overrides.planName !== undefined) {
        regUpdate.plan_name = String(overrides.planName).trim();
      }
      if (overrides.planPrice !== undefined) {
        regUpdate.plan_price = String(overrides.planPrice).trim();
      }
      if (overrides.utrNumber !== undefined) {
        regUpdate.utr_number = String(overrides.utrNumber).trim();
      }
      if (overrides.referralCode !== undefined) {
        regUpdate.referral_code = String(overrides.referralCode).trim() || null;
      }
      if (overrides.status && ['Pending', 'Approved'].includes(overrides.status)) {
        regUpdate.status = overrides.status;
      }
      if (overrides.dateOfApplication) {
        const parsedApp = new Date(overrides.dateOfApplication);
        if (!isNaN(parsedApp.getTime())) {
          regUpdate.created_at = parsedApp.toISOString();
        }
      }
      if (overrides.issueDate) {
        const parsedIssue = new Date(overrides.issueDate);
        if (!isNaN(parsedIssue.getTime())) {
          regUpdate.approval_email_sent_at = parsedIssue.toISOString();
        }
      }

      const { error: updErr } = await supabaseAdmin
        .from('registrations')
        .update(regUpdate)
        .eq('id', regId);

      if (updErr) {
        const isDuplicateIntern =
          updErr.code === '23505' ||
          String(updErr.message || '').includes('ux_registrations_intern_number') ||
          String(updErr.message || '').toLowerCase().includes('duplicate key');
        if (isDuplicateIntern) {
          return res.status(409).json({
            code: 'DUPLICATE_INTERN_NUMBER',
            error: resolvedDbInternNumber
              ? `Intern ID "${resolvedDbInternNumber}" is already assigned to another student. Leave it blank to auto-generate on approval or enter a unique ID.`
              : 'Duplicate blank Intern ID detected in database. Please run the non-destructive intern_number cleanup SQL.'
          });
        }
        return res.status(500).json({ error: 'Failed to save registration changes: ' + updErr.message });
      }

      // Sync linked student row if present
      const { data: studentRow } = await supabaseAdmin
        .from('students')
        .select('id')
        .eq('registration_id', regId)
        .maybeSingle();

      if (studentRow?.id) {
        await supabaseAdmin
          .from('students')
          .update({
            full_name: resolvedFullName,
            ...(regUpdate.email ? { email: regUpdate.email } : {}),
            intern_number: resolvedDbInternNumber,
            domain: resolvedDomain,
            duration: resolvedDuration,
            start_date: resolvedStartDate,
            end_date: resolvedEndDate
          })
          .eq('id', studentRow.id);
      }

      if (body.saveOnly) {
        return res.status(200).json({
          success: true,
          intern_number: resolvedDbInternNumber,
          message: 'Registration details saved successfully.'
        });
      }
    }

    const pdfBuffer = await generateOfferLetterPdf({
      fullName: resolvedFullName,
      internNumber: resolvedInternNumberForPdf,
      college: resolvedCollege,
      department: resolvedDepartment,
      domain: resolvedDomain,
      mode: resolvedMode,
      internshipDuration: resolvedDuration,
      startDate: resolvedStartDate,
      endDate: resolvedEndDate,
      dateOfApplication: resolvedApplicationDate,
      issueDate: resolvedIssueDate
    });

    const safeName = (resolvedFullName || 'Intern').replace(/[^a-zA-Z0-9]/g, '_');
    const filename = `DAKH_Offer_Letter_${safeName}.pdf`;
    const isInline = body.inline === true || req.query.inline === '1';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${isInline ? 'inline' : 'attachment'}; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(pdfBuffer);
  } catch (err) {
    console.error('Error generating offer letter:', err);
    return res.status(500).json({ error: err.message || 'Failed to generate offer letter' });
  }
}
