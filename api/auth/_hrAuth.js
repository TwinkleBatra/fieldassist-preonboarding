/**
 * Shared helpers for HR email + access-code sign-in.
 *
 * Runs on the server only (Vercel functions, and the dev server through server.ts).
 * Nothing here is imported by the browser bundle, so no secret ever reaches the client.
 *
 * Environment:
 *   HR_SESSION_SECRET   required, 32+ random characters, signs the session token
 *   HR_PASSWORD         optional shared HR password; password sign-in is off while it is unset
 *   HR_PASSWARD         legacy alias for the same value, kept so a misspelled Vercel variable still works
 *   HR_ACCESS_CODE      shared access code for allowlisted emails
 *   HR_ACCESS_CODES     optional JSON map of email -> code, takes precedence per email
 *   HR_ALLOWED_EMAILS   optional comma separated extra emails allowed in
 *   FIREBASE_SERVICE_ACCOUNT_JSON  optional, lets the hrAdmins collection be checked
 *   FIREBASE_PROJECT_ID / FIREBASE_FIRESTORE_DATABASE  optional overrides
 */

import crypto from 'node:crypto';

export const OWNER_EMAILS = [
  'twinkle.verma@fieldassist.com',
  'twinkle.verma@flick2know.com'
];

const DEFAULT_FIRESTORE_DATABASE = '(default)';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days, kept on the device
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;

export function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function parseBody(body) {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      return JSON.parse(body);
    } catch {
      return {};
    }
  }
  return body;
}

function envEmailList() {
  return (process.env.HR_ALLOWED_EMAILS || '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

export function isEnvAllowlisted(email) {
  if (OWNER_EMAILS.includes(email)) return true;
  return envEmailList().includes(email);
}

/**
 * Looks the email up in the hrAdmins collection, using a service account when one
 * is configured. Returns null when the lookup is not available, so callers can
 * fail closed without pretending the collection was checked.
 */
async function hrAdminDocExists(email) {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;

  let credentials;
  try {
    credentials = JSON.parse(raw);
  } catch {
    return null;
  }

  const { google } = await import('googleapis');
  const authClient = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/datastore']
  });
  const client = await authClient.getClient();
  const accessToken = await client.getAccessToken();
  const token = typeof accessToken === 'string' ? accessToken : accessToken?.token;
  if (!token) return null;

  const projectId = process.env.FIREBASE_PROJECT_ID || credentials.project_id;
  if (!projectId) return null;
  const databaseId = process.env.FIREBASE_FIRESTORE_DATABASE || DEFAULT_FIRESTORE_DATABASE;

  const url =
    'https://firestore.googleapis.com/v1/projects/' +
    encodeURIComponent(projectId) +
    '/databases/' +
    encodeURIComponent(databaseId) +
    '/documents/hrAdmins/' +
    encodeURIComponent(email);

  const response = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(5000)
  });

  if (response.status === 200) return true;
  if (response.status === 404) return false;
  throw new Error('Firestore hrAdmins lookup failed with HTTP ' + response.status);
}

export async function isAllowlisted(email) {
  if (isEnvAllowlisted(email)) return true;
  return (await hrAdminDocExists(email)) === true;
}

/**
 * Local testing only. Off unless HR_ALLOW_DEV_CODE=true is set explicitly on a
 * non-production process; production has no static code at all.
 */
export function devCode() {
  if (process.env.HR_ALLOW_DEV_CODE !== 'true') return null;
  if (process.env.NODE_ENV === 'production') return null;
  const code = (process.env.HR_DEV_CODE || '').trim();
  return code || null;
}

export function sessionConfigured() {
  return (process.env.HR_SESSION_SECRET || '').length >= 32;
}

export function safeEqual(left, right) {
  const a = Buffer.from(String(left), 'utf8');
  const b = Buffer.from(String(right), 'utf8');
  if (a.length !== b.length) {
    crypto.timingSafeEqual(a, a);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

/**
 * The shared HR password. HR_PASSWORD is the name to use; HR_PASSWARD is a legacy
 * alias for the misspelled variable that was created in Vercel by mistake, so the
 * portal works either way. Remove the alias once HR_PASSWORD exists.
 */
function hrPasswordValue() {
  return process.env.HR_PASSWORD || process.env.HR_PASSWARD || '';
}

/**
 * Password sign-in is an extra door next to the emailed code, used while the mail
 * path is unavailable. It is off unless the password is set on the server, so
 * nothing changes until the variable exists.
 */
export function passwordSignInEnabled() {
  return hrPasswordValue().length > 0;
}

/**
 * Constant-time password check. Both sides are hashed first so the buffers are the
 * same length: timingSafeEqual then never throws, and nothing about the stored
 * password's length leaks through a length check.
 */
export function passwordMatches(candidate) {
  const expected = hrPasswordValue();
  if (!expected) return false;
  if (typeof candidate !== 'string' || candidate.length === 0) return false;

  const a = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const b = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function sessionSecret() {
  return process.env.HR_SESSION_SECRET || '';
}

function toBase64Url(input) {
  return Buffer.from(input).toString('base64url');
}

export function createSessionToken(email, options = {}) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = issuedAt + SESSION_TTL_SECONDS;
  const payload = { e: email, k: options.kind || 'hr', iat: issuedAt, exp: expiresAt };
  if (options.candidateId) payload.cid = options.candidateId;
  const body = toBase64Url(JSON.stringify(payload));
  const signature = crypto.createHmac('sha256', sessionSecret()).update(body).digest('base64url');
  return {
    token: 'v1.' + body + '.' + signature,
    expiresAt: new Date(expiresAt * 1000).toISOString()
  };
}

export function verifySessionToken(token) {
  const secret = sessionSecret();
  if (!secret || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;

  const body = parts[1];
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (!safeEqual(expected, parts[2])) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (!payload || typeof payload.e !== 'string' || typeof payload.exp !== 'number') return null;
  if (payload.exp * 1000 < Date.now()) return null;

  return {
    email: payload.e,
    kind: payload.k === 'candidate' ? 'candidate' : 'hr',
    candidateId: typeof payload.cid === 'string' ? payload.cid : null,
    expiresAt: new Date(payload.exp * 1000).toISOString()
  };
}

const attempts = new Map();

export function tooManyAttempts(key) {
  const now = Date.now();
  const record = attempts.get(key);
  if (!record || now - record.first > ATTEMPT_WINDOW_MS) {
    attempts.set(key, { first: now, count: 1 });
    return false;
  }
  record.count += 1;
  return record.count > MAX_ATTEMPTS;
}

export function clearAttempts(key) {
  attempts.delete(key);
}

export function clientKey(req) {
  const forwarded = req.headers && req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const ip = typeof raw === 'string' ? raw.split(',')[0].trim() : '';
  return ip || 'unknown';
}
