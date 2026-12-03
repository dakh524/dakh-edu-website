import crypto from 'crypto';

const DEFAULT_VERIFY_BASE_URL = 'https://www.dakhedusolutions.in/verify';

/**
 * Derive Certificate ID dynamically from an existing Intern ID.
 * Replaces ONLY the `INT` segment with `CERT`, preserving prefix, year, and serial number.
 *
 * Examples:
 *  - "DES/INT/2026/0078"   -> "DES/CERT/2026/0078"
 *  - "DAKH/INT/2026/1001"  -> "DAKH/CERT/2026/1001"
 *  - "DAKH/INTERN/2026/1001" -> "DAKH/CERT/2026/1001"
 */
export function deriveCertificateId(internId) {
  if (!internId || typeof internId !== 'string') {
    throw new Error('Valid Intern ID is required to derive Certificate ID');
  }
  const trimmed = internId.trim();
  if (!trimmed) {
    throw new Error('Intern ID cannot be empty');
  }

  // Replace only the INT (or legacy INTERN) segment, preserving surrounding slashes, year, and serial
  if (/(^|\/)INT(\/|$)/i.test(trimmed)) {
    return trimmed.replace(/(^|\/)INT(\/|$)/i, '$1CERT$2');
  }
  if (/(^|\/)INTERN(\/|$)/i.test(trimmed)) {
    return trimmed.replace(/(^|\/)INTERN(\/|$)/i, '$1CERT$2');
  }

  // Already a CERT ID? Preserve it cleanly
  if (/(^|\/)CERT(\/|$)/i.test(trimmed)) {
    return trimmed.replace(/(^|\/)CERT(\/|$)/i, '$1CERT$2');
  }

  // Fallback for non-standard IDs: keep deterministic prefix without losing serial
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

  // If user typed a Certificate ID (e.g. DES/CERT/2026/0078), map CERT -> INT and INTERN
  if (/(^|\/)CERT(\/|$)/i.test(trimmed)) {
    const asInt = trimmed.replace(/(^|\/)CERT(\/|$)/i, '$1INT$2');
    const asIntern = trimmed.replace(/(^|\/)CERT(\/|$)/i, '$1INTERN$2');
    candidates.add(asInt);
    candidates.add(asInt.toUpperCase());
    candidates.add(asIntern);
    candidates.add(asIntern.toUpperCase());
  }

  // If user typed an Intern ID, also include normalized uppercase and CERT form for legacy certificates table check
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
 * Format: <base64url(payloadJson)>.<base64url(hmacSha256)>
 */
export function createSignedVerificationToken({ internId, registrationId = null }, secretOverride = null) {
  if (!internId || typeof internId !== 'string' || !internId.trim()) {
    throw new Error('internId is required to create a verification token');
  }

  const secret = getSigningSecret(secretOverride);
  const payload = {
    v: 1,
    iid: internId.trim(),
    ...(registrationId ? { rid: String(registrationId) } : {})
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
 * Returns { valid: true, internId, registrationId } or { valid: false, reason }.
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
      registrationId: parsed.rid || null
    };
  } catch {
    return { valid: false, reason: 'Unable to decode verification token payload.' };
  }
}

/**
 * Build full public QR verification URL pointing to https://www.dakhedusolutions.in/verify?token=...
 */
export function buildVerificationUrl({ internId, registrationId = null, baseUrl = null, secretOverride = null }) {
  const token = createSignedVerificationToken({ internId, registrationId }, secretOverride);
  const cleanBase = (baseUrl || process.env.CERTIFICATE_VERIFY_URL || DEFAULT_VERIFY_BASE_URL).replace(/\/+$/, '');
  return `${cleanBase}?token=${encodeURIComponent(token)}`;
}

/**
 * Validate whether a registration/student pair is approved & eligible for certificate issuance or public verification.
 *
 * mode = 'issue': checks that registration is Approved and has a valid Intern ID.
 * mode = 'verify': checks that registration is Approved, has a valid Intern ID, AND certificate issuance/completion is confirmed.
 */
export function validateCertificateEligibility({ registration, student = null, legacyCert = null, mode = 'verify' }) {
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

  // Registration approval check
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
  const isStudentCompleted = student?.status === 'Completed';
  const hasLegacyCert = Boolean(legacyCert);

  if (!isCertSent && !isStudentCompleted && !hasLegacyCert) {
    return {
      eligible: false,
      code: 'CERTIFICATE_NOT_ISSUED',
      message: 'This internship is currently active or pending completion. A completion certificate has not been issued yet.'
    };
  }

  return {
    eligible: true,
    code: 'VERIFIED',
    internNumber,
    certificateId: deriveCertificateId(internNumber)
  };
}
