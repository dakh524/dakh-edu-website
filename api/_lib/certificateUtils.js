import crypto from 'crypto';

const DEFAULT_VERIFY_BASE_URL = 'https://www.dakhedusolutions.in/verify';

export const CERTIFICATE_TYPES = {
  COMPLETION: 'completion',
  PARTICIPATION: 'participation'
};

export const CERTIFICATION_LABELS = {
  [CERTIFICATE_TYPES.COMPLETION]: 'Internship Completion – Project Verified',
  [CERTIFICATE_TYPES.PARTICIPATION]: 'Internship Participation – Training Verified'
};

/**
 * Normalize certificate type safely (defaults to 'completion' for backward compatibility).
 */
export function normalizeCertificateType(rawType) {
  const val = String(rawType || '').trim().toLowerCase();
  if (val === 'participation' || val === 'training' || val === 'training_participation') {
    return CERTIFICATE_TYPES.PARTICIPATION;
  }
  return CERTIFICATE_TYPES.COMPLETION;
}

export function getCertificationLabel(certificateType) {
  const normalized = normalizeCertificateType(certificateType);
  return CERTIFICATION_LABELS[normalized];
}

/**
 * Parse YYYY-MM-DD or Date into YYYY-MM-DD in Asia/Kolkata timezone for accurate IST date comparisons.
 */
export function toKolkataYMD(dateInput = new Date()) {
  if (!dateInput) return null;
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(d);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return year && month && day ? `${year}-${month}-${day}` : null;
}

/**
 * Check whether the internship end date has been reached (todayIST >= endDateYMD).
 */
export function hasInternshipEnded(endDate, referenceDate = new Date()) {
  const endYmd = toKolkataYMD(endDate);
  if (!endYmd) {
    return { ended: false, missingEndDate: true, endYmd: null, todayYmd: toKolkataYMD(referenceDate) };
  }
  const todayYmd = toKolkataYMD(referenceDate);
  return {
    ended: todayYmd >= endYmd,
    missingEndDate: false,
    endYmd,
    todayYmd
  };
}

/**
 * Derive Certificate ID dynamically from an existing Intern ID.
 * Replaces ONLY the `INT` segment with `CERT`, preserving prefix, year, and serial number.
 */
export function deriveCertificateId(internId) {
  if (!internId || typeof internId !== 'string') {
    throw new Error('Valid Intern ID is required to derive Certificate ID');
  }
  const trimmed = internId.trim();
  if (!trimmed) {
    throw new Error('Intern ID cannot be empty');
  }

  if (/(^|\/)INT(\/|$)/i.test(trimmed)) {
    return trimmed.replace(/(^|\/)INT(\/|$)/i, '$1CERT$2');
  }
  if (/(^|\/)INTERN(\/|$)/i.test(trimmed)) {
    return trimmed.replace(/(^|\/)INTERN(\/|$)/i, '$1CERT$2');
  }
  if (/(^|\/)CERT(\/|$)/i.test(trimmed)) {
    return trimmed.replace(/(^|\/)CERT(\/|$)/i, '$1CERT$2');
  }

  return `DES/CERT/${trimmed}`;
}

/**
 * Given a user-supplied ID (either Intern ID or Certificate ID), return all candidate
 * Intern IDs to match against existing Supabase `intern_number` values (read-only).
 */
export function deriveInternIdCandidates(rawId) {
  if (!rawId || typeof rawId !== 'string') return [];
  const trimmed = rawId.trim();
  if (!trimmed) return [];

  const candidates = new Set([trimmed, trimmed.toUpperCase()]);

  if (/(^|\/)CERT(\/|$)/i.test(trimmed)) {
    const asInt = trimmed.replace(/(^|\/)CERT(\/|$)/i, '$1INT$2');
    const asIntern = trimmed.replace(/(^|\/)CERT(\/|$)/i, '$1INTERN$2');
    candidates.add(asInt);
    candidates.add(asInt.toUpperCase());
    candidates.add(asIntern);
    candidates.add(asIntern.toUpperCase());
  }

  if (/(^|\/)INT(\/|$)/i.test(trimmed)) {
    const asCert = trimmed.replace(/(^|\/)INT(\/|$)/i, '$1CERT$2');
    candidates.add(asCert);
    candidates.add(asCert.toUpperCase());
  }

  return Array.from(candidates);
}

/**
 * Resolve server-side HMAC signing secret (never exposed client-side).
 */
function getSigningSecret(explicitSecret) {
  const isLocalDev = process.env.VERCEL_ENV !== 'production' && process.env.NODE_ENV !== 'production';
  const secret =
    explicitSecret ||
    process.env.CERTIFICATE_SIGNING_SECRET ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.CRON_SECRET ||
    process.env.INTERNAL_WORKER_KEY ||
    (isLocalDev ? process.env.VITE_SUPABASE_ANON_KEY : null);

  if (!secret) {
    throw new Error(
      'Server configuration error: CERTIFICATE_SIGNING_SECRET (or SUPABASE_SECRET_KEY) is required to sign verification tokens.'
    );
  }
  return secret;
}

/**
 * Create a compact, tamper-evident HMAC-SHA256 signed verification token.
 * Backward compatible with v1 tokens; includes `ct` ('completion' | 'participation')
 * so upgraded credentials can accurately detect & flag superseded participation QR codes.
 */
export function createSignedVerificationToken(
  { internId, registrationId = null, certificateType = null },
  secretOverride = null
) {
  if (!internId || typeof internId !== 'string' || !internId.trim()) {
    throw new Error('internId is required to create a verification token');
  }

  const secret = getSigningSecret(secretOverride);
  const payload = {
    v: 1,
    iid: internId.trim(),
    ...(registrationId ? { rid: String(registrationId) } : {}),
    ...(certificateType ? { ct: normalizeCertificateType(certificateType) } : {})
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');

  return `${encodedPayload}.${sig}`;
}

/**
 * Verify a signed verification token using constant-time comparison.
 * Returns { valid: true, internId, registrationId, certificateType } or { valid: false, reason }.
 */
export function verifySignedVerificationToken(token, secretOverride = null) {
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'Missing verification token.' };
  }

  const parts = token.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'Malformed verification token.' };
  }

  let secret;
  try {
    secret = getSigningSecret(secretOverride);
  } catch (err) {
    return { valid: false, reason: err.message };
  }

  const [encodedPayload, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');

  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: 'Invalid or tampered verification token signature.' };
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (!parsed || parsed.v !== 1 || typeof parsed.iid !== 'string' || !parsed.iid.trim()) {
      return { valid: false, reason: 'Invalid verification token payload.' };
    }
    return {
      valid: true,
      internId: parsed.iid.trim(),
      registrationId: parsed.rid || null,
      certificateType: parsed.ct ? normalizeCertificateType(parsed.ct) : null
    };
  } catch {
    return { valid: false, reason: 'Unable to decode verification token payload.' };
  }
}

/**
 * Build full public QR verification URL pointing to https://www.dakhedusolutions.in/verify?token=...
 */
export function buildVerificationUrl({
  internId,
  registrationId = null,
  certificateType = null,
  baseUrl = null,
  secretOverride = null
}) {
  const token = createSignedVerificationToken(
    { internId, registrationId, certificateType },
    secretOverride
  );
  const cleanBase = (baseUrl || process.env.CERTIFICATE_VERIFY_URL || DEFAULT_VERIFY_BASE_URL).replace(/\/+$/, '');
  return `${cleanBase}?token=${encodeURIComponent(token)}`;
}

/**
 * Validate whether a registration/student pair is approved & eligible for certificate issuance or public verification.
 * Preserves full backward compatibility with all existing tests & legacy issued certificates.
 */
export function validateCertificateEligibility({
  registration,
  student = null,
  legacyCert = null,
  mode = 'verify',
  referenceDate = new Date()
}) {
  if (!registration && !student && !legacyCert) {
    return {
      eligible: false,
      code: 'NOT_FOUND',
      message: 'No internship record was found matching this ID.'
    };
  }

  const internNumber = (
    registration?.intern_number ||
    student?.intern_number ||
    legacyCert?.certificate_code ||
    ''
  ).trim();

  if (!internNumber) {
    return {
      eligible: false,
      code: 'MISSING_INTERN_ID',
      message: 'An official Intern ID has not been assigned to this registration yet.'
    };
  }

  if (registration && registration.status !== 'Approved') {
    return {
      eligible: false,
      code: 'REGISTRATION_NOT_APPROVED',
      message: 'This internship registration has not been approved yet.'
    };
  }

  if (mode === 'issue') {
    return {
      eligible: true,
      code: 'ELIGIBLE_FOR_ISSUE',
      internNumber,
      certificateId: deriveCertificateId(internNumber)
    };
  }

  // Public verification & download check: must confirm certificate has been issued / completed
  const isCertSent = registration?.cert_email_status === 'sent';
  const isCertScheduled = registration?.cert_email_status === 'scheduled';
  const isStudentCompleted = student?.status === 'Completed';
  const hasLegacyCert = Boolean(legacyCert);

  const effectiveEndDate = registration?.end_date || student?.end_date || null;
  const endCheck = effectiveEndDate ? hasInternshipEnded(effectiveEndDate, referenceDate) : null;

  // Guard: If certificate is approved & scheduled for the completion date, keep it locked until that date!
  if (isCertScheduled) {
    if (endCheck && !endCheck.ended) {
      return {
        eligible: false,
        code: 'CERTIFICATE_SCHEDULED',
        scheduledForYmd: endCheck.endYmd,
        message: `Your project has been approved! Your official certificate is scheduled to be shared automatically on your internship completion date (${endCheck.endYmd}).`
      };
    }
    return {
      eligible: true,
      code: 'VERIFIED',
      internNumber,
      certificateId: deriveCertificateId(internNumber)
    };
  }

  // Guard: If Admin marked intern completed early before end date (and cert not sent/legacy), do not release early
  if (isStudentCompleted && !isCertSent && !hasLegacyCert && endCheck && !endCheck.ended) {
    return {
      eligible: false,
      code: 'CERTIFICATE_SCHEDULED',
      scheduledForYmd: endCheck.endYmd,
      message: `Your internship work is marked completed. Your official certificate will be available on your internship completion date (${endCheck.endYmd}).`
    };
  }

  if (!isCertSent && !isStudentCompleted && !hasLegacyCert) {
    return {
      eligible: false,
      code: 'CERTIFICATE_NOT_ISSUED',
      message: 'This internship is currently active or pending completion. A certificate has not been issued yet.'
    };
  }

  return {
    eligible: true,
    code: 'VERIFIED',
    internNumber,
    certificateId: deriveCertificateId(internNumber)
  };
}

/**
 * Comprehensive Backend Certificate Type & Eligibility Evaluator.
 * Enforces:
 *   1. Registration must be Approved and have an Intern ID.
 *   2. Certificates CANNOT be generated before the internship end date.
 *   3. Template A (Completion): requires verified/approved project submission (or explicit admin project approval + title).
 *   4. Template B (Participation): requires verified training participation (LMS activity/progress or explicit admin training verification).
 *   5. Recommends the appropriate template automatically and detects upgrade-from-participation eligibility.
 */
export function evaluateDualCertificateEligibility({
  registration,
  student = null,
  approvedSubmissionsCount = 0,
  completedModulesCount = 0,
  existingCertOutbox = null,
  requestedType = null,
  projectApproved = false,
  projectTitle = '',
  trainingVerified = false,
  overrideEndDate = null,
  allowScheduleBeforeEndDate = false,
  referenceDate = new Date()
}) {
  const baseCheck = validateCertificateEligibility({ registration, student, mode: 'issue', referenceDate });
  if (!baseCheck.eligible) {
    return {
      eligible: false,
      code: baseCheck.code,
      message: baseCheck.message,
      recommendedType: null,
      canIssueCompletion: false,
      canIssueParticipation: false,
      canUpgradeToCompletion: false,
      canScheduleBeforeEndDate: false,
      isScheduled: false,
      scheduledForYmd: null,
      endDatePassed: false,
      projectStatus: 'unapproved',
      trainingStatus: 'unverified'
    };
  }

  const effectiveEndDate = overrideEndDate || registration?.end_date || student?.end_date || null;
  const endCheck = hasInternshipEnded(effectiveEndDate, referenceDate);

  // Detect scheduled-for-completion-date certificate job
  const isScheduled =
    existingCertOutbox?.status === 'scheduled' ||
    registration?.cert_email_status === 'scheduled';
  const scheduledForYmd = isScheduled
    ? (existingCertOutbox?.payload?.scheduledForYmd || endCheck.endYmd || null)
    : null;
  const scheduledCertificateType = isScheduled
    ? normalizeCertificateType(existingCertOutbox?.payload?.certificateType || CERTIFICATE_TYPES.COMPLETION)
    : null;

  // Determine current issued certificate type (if already sent)
  const isAlreadyIssued = registration?.cert_email_status === 'sent' || Boolean(existingCertOutbox?.status === 'sent');
  const currentIssuedType = isAlreadyIssued
    ? normalizeCertificateType(existingCertOutbox?.payload?.certificateType || CERTIFICATE_TYPES.COMPLETION)
    : null;

  // Project approval evidence from DB or Admin confirmation
  const hasApprovedSubmission = Number(approvedSubmissionsCount) > 0;
  const hasCompletedProjectInDb =
    student?.status === 'Completed' && Boolean((student?.selected_project || '').trim());
  const isProjectVerifiedInDb =
    hasApprovedSubmission ||
    hasCompletedProjectInDb ||
    (isScheduled && scheduledCertificateType === CERTIFICATE_TYPES.COMPLETION) ||
    (isAlreadyIssued && currentIssuedType === CERTIFICATE_TYPES.COMPLETION);
  const effectiveProjectApproved = isProjectVerifiedInDb || (Boolean(projectApproved) && Boolean(String(projectTitle || '').trim()));

  // Training participation evidence from DB or Admin confirmation
  const hasLmsProgress =
    Number(completedModulesCount) > 0 ||
    Number(student?.progress_percentage || 0) > 0 ||
    hasApprovedSubmission;
  const isTrainingVerifiedInDb =
    hasLmsProgress ||
    (isAlreadyIssued && currentIssuedType === CERTIFICATE_TYPES.PARTICIPATION) ||
    Boolean(existingCertOutbox?.payload?.trainingVerified);
  const effectiveTrainingVerified = isTrainingVerifiedInDb || Boolean(trainingVerified);

  const canScheduleBeforeEndDate = !endCheck.missingEndDate && !endCheck.ended;

  // Auto-recommendation based on verified eligibility and project status
  let recommendedType = null;
  let recommendationReason = '';

  if (endCheck.missingEndDate) {
    recommendationReason = 'Internship end date is not set yet. Please set the internship schedule before issuing or scheduling a certificate.';
  } else if (!endCheck.ended) {
    recommendedType = effectiveProjectApproved ? CERTIFICATE_TYPES.COMPLETION : CERTIFICATE_TYPES.COMPLETION;
    recommendationReason = isScheduled
      ? `Approved & scheduled! Official certificate will be shared automatically on the intern's completion date (${scheduledForYmd || endCheck.endYmd}).`
      : `Internship ends on ${endCheck.endYmd}. If the intern completed their project early, you can approve now and schedule automatic delivery on ${endCheck.endYmd}.`;
  } else if (effectiveProjectApproved) {
    recommendedType = CERTIFICATE_TYPES.COMPLETION;
    recommendationReason =
      currentIssuedType === CERTIFICATE_TYPES.PARTICIPATION
        ? 'Project is approved — eligible to upgrade from Training Participation to Internship Completion Certificate.'
        : 'Project is submitted & approved — recommended for Internship Completion Certificate (Project Verified).';
  } else if (effectiveTrainingVerified || student) {
    recommendedType = CERTIFICATE_TYPES.PARTICIPATION;
    recommendationReason =
      'Internship period ended with training participation. Recommended for Training Participation Certificate (can be upgraded later upon project approval).';
  } else {
    recommendationReason = 'Verify training participation or project approval before generating a certificate.';
  }

  const canIssueCompletion = endCheck.ended && effectiveProjectApproved;
  const canIssueParticipation =
    endCheck.ended &&
    effectiveTrainingVerified &&
    currentIssuedType !== CERTIFICATE_TYPES.COMPLETION;
  const canUpgradeToCompletion =
    currentIssuedType === CERTIFICATE_TYPES.PARTICIPATION && endCheck.ended;

  // If a specific requestedType was provided (for backend issuance/scheduling enforcement), validate it strictly!
  if (requestedType) {
    const normalizedReq = normalizeCertificateType(requestedType);

    if (endCheck.missingEndDate) {
      return {
        eligible: false,
        code: 'MISSING_END_DATE',
        message: 'Cannot generate or schedule certificate: internship end date is missing. Please update the schedule first.',
        recommendedType,
        currentIssuedType,
        isScheduled,
        scheduledForYmd,
        scheduledCertificateType,
        canScheduleBeforeEndDate: false,
        canIssueCompletion,
        canIssueParticipation,
        canUpgradeToCompletion,
        endDatePassed: false,
        endDateYmd: endCheck.endYmd,
        todayYmd: endCheck.todayYmd
      };
    }

    if (!endCheck.ended && !allowScheduleBeforeEndDate) {
      return {
        eligible: false,
        code: 'INTERNSHIP_NOT_ENDED',
        message: `Certificates cannot be generated before the internship end date (${endCheck.endYmd}). Today is ${endCheck.todayYmd}. Use "Approve & Share on Completion Date" to schedule automatic delivery.`,
        recommendedType,
        currentIssuedType,
        isScheduled,
        scheduledForYmd,
        scheduledCertificateType,
        canScheduleBeforeEndDate: true,
        canIssueCompletion,
        canIssueParticipation,
        canUpgradeToCompletion,
        endDatePassed: false,
        endDateYmd: endCheck.endYmd,
        todayYmd: endCheck.todayYmd
      };
    }

    if (normalizedReq === CERTIFICATE_TYPES.COMPLETION) {
      if (!effectiveProjectApproved) {
        return {
          eligible: false,
          code: 'PROJECT_NOT_APPROVED',
          message: 'Project Completion Certificate requires verified project submission, approval confirmation, and a valid Project Title.',
          recommendedType,
          currentIssuedType,
          isScheduled,
          scheduledForYmd,
          scheduledCertificateType,
          canScheduleBeforeEndDate,
          canIssueCompletion,
          canIssueParticipation,
          canUpgradeToCompletion,
          endDatePassed: endCheck.ended,
          endDateYmd: endCheck.endYmd,
          todayYmd: endCheck.todayYmd
        };
      }
      if (!String(projectTitle || student?.selected_project || '').trim()) {
        return {
          eligible: false,
          code: 'MISSING_PROJECT_TITLE',
          message: 'Project Title is required for the Project Completion Certificate.',
          recommendedType,
          currentIssuedType,
          isScheduled,
          scheduledForYmd,
          scheduledCertificateType,
          canScheduleBeforeEndDate,
          canIssueCompletion,
          canIssueParticipation,
          canUpgradeToCompletion,
          endDatePassed: endCheck.ended,
          endDateYmd: endCheck.endYmd,
          todayYmd: endCheck.todayYmd
        };
      }
    }

    if (normalizedReq === CERTIFICATE_TYPES.PARTICIPATION) {
      if (currentIssuedType === CERTIFICATE_TYPES.COMPLETION) {
        return {
          eligible: false,
          code: 'ALREADY_COMPLETED',
          message: 'This intern already holds an active Internship Completion Certificate (Project Verified) and cannot be downgraded to Training Participation.',
          recommendedType: CERTIFICATE_TYPES.COMPLETION,
          currentIssuedType,
          isScheduled,
          scheduledForYmd,
          scheduledCertificateType,
          canScheduleBeforeEndDate,
          canIssueCompletion,
          canIssueParticipation: false,
          canUpgradeToCompletion: false,
          endDatePassed: endCheck.ended,
          endDateYmd: endCheck.endYmd,
          todayYmd: endCheck.todayYmd
        };
      }

      if (!effectiveTrainingVerified) {
        return {
          eligible: false,
          code: 'TRAINING_NOT_VERIFIED',
          message: 'Training participation must be verified (via LMS progress or explicit Admin verification) before issuing or scheduling a Training Participation Certificate.',
          recommendedType,
          currentIssuedType,
          isScheduled,
          scheduledForYmd,
          scheduledCertificateType,
          canScheduleBeforeEndDate,
          canIssueCompletion,
          canIssueParticipation,
          canUpgradeToCompletion,
          endDatePassed: endCheck.ended,
          endDateYmd: endCheck.endYmd,
          todayYmd: endCheck.todayYmd
        };
      }
    }

    const shouldSchedule = !endCheck.ended && allowScheduleBeforeEndDate;

    return {
      eligible: true,
      code: shouldSchedule
        ? 'ELIGIBLE_FOR_SCHEDULE'
        : currentIssuedType === CERTIFICATE_TYPES.PARTICIPATION && normalizedReq === CERTIFICATE_TYPES.COMPLETION
          ? 'ELIGIBLE_FOR_UPGRADE'
          : 'ELIGIBLE',
      shouldSchedule,
      internNumber: baseCheck.internNumber,
      certificateId: baseCheck.certificateId,
      certificateType: normalizedReq,
      certificationLabel: getCertificationLabel(normalizedReq),
      isUpgrade: currentIssuedType === CERTIFICATE_TYPES.PARTICIPATION && normalizedReq === CERTIFICATE_TYPES.COMPLETION,
      recommendedType,
      recommendationReason,
      currentIssuedType,
      isScheduled,
      scheduledForYmd: shouldSchedule ? endCheck.endYmd : scheduledForYmd,
      scheduledCertificateType,
      canScheduleBeforeEndDate,
      canIssueCompletion,
      canIssueParticipation,
      canUpgradeToCompletion,
      endDatePassed: endCheck.ended,
      endDateYmd: endCheck.endYmd,
      todayYmd: endCheck.todayYmd,
      isProjectVerifiedInDb,
      isTrainingVerifiedInDb
    };
  }

  // Inspection / recommendation mode (no requestedType enforcement)
  return {
    eligible: endCheck.ended,
    code: endCheck.ended ? 'READY' : (endCheck.missingEndDate ? 'MISSING_END_DATE' : 'INTERNSHIP_NOT_ENDED'),
    message: recommendationReason,
    internNumber: baseCheck.internNumber,
    certificateId: baseCheck.certificateId,
    recommendedType,
    recommendationReason,
    currentIssuedType,
    isScheduled,
    scheduledForYmd,
    scheduledCertificateType,
    canScheduleBeforeEndDate,
    canIssueCompletion,
    canIssueParticipation,
    canUpgradeToCompletion,
    endDatePassed: endCheck.ended,
    endDateYmd: endCheck.endYmd,
    todayYmd: endCheck.todayYmd,
    isProjectVerifiedInDb,
    isTrainingVerifiedInDb
  };
}
