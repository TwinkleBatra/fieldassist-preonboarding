/**
 * /api/auth/password
 *
 * The interim way in for HR while the email-code path cannot send mail (the
 * FieldAssist mailbox needs SMTP AUTH from IT first). It is a second door onto the
 * same session: a correct password returns the same 30-day signed token the code
 * path returns, so the dashboard, the Firestore rules and sign-out all behave the
 * same.
 *
 *   GET   -> { ok, enabled, sessionConfigured }  whether the password form should
 *            exist at all. It only reports whether HR_PASSWORD is set; the value
 *            never leaves the server.
 *   POST  { email, password } -> { ok, email, token, expiresAt, firebaseToken }
 *
 * Both live in one route because the Hobby plan caps a deployment at 12 Serverless
 * Functions and this has to fit beside the existing ones.
 *
 * Environment:
 *   HR_PASSWORD   the shared HR password. When it is unset the POST is closed and
 *                 the sign-in page hides the password form entirely.
 *
 * The password is compared in constant time against the server value, is never
 * returned, and only allowlisted HR emails can use it.
 */

import {
  normalizeEmail,
  isValidEmail,
  parseBody,
  isAllowlisted,
  sessionConfigured,
  passwordSignInEnabled,
  passwordMatches,
  createSessionToken,
  tooManyAttempts,
  clearAttempts,
  clientKey
} from './_hrAuth.js';
import { createHrToken } from './_firebaseAdmin.js';

const GENERIC_REJECTION = 'That email and password do not match.';
const TOO_MANY = 'Too many tries. Wait 10 minutes, then try again.';

function sendStatus(res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    ok: true,
    enabled: passwordSignInEnabled(),
    sessionConfigured: sessionConfigured()
  });
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    sendStatus(res);
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, message: 'Method not allowed.' });
    return;
  }

  if (!sessionConfigured()) {
    res.status(500).json({
      ok: false,
      message: 'Sign-in is not set up yet: HR_SESSION_SECRET is missing on the server.'
    });
    return;
  }

  if (!passwordSignInEnabled()) {
    res.status(503).json({
      ok: false,
      message: 'Password sign-in is not turned on for this portal. Use the email code.'
    });
    return;
  }

  const body = parseBody(req.body);
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';

  if (!isValidEmail(email) || !password) {
    res.status(400).json({ ok: false, message: 'Enter your work email and the HR password.' });
    return;
  }

  // No real password is this long. Refuse before hashing so a huge body cannot be
  // used to burn CPU.
  if (password.length > 200) {
    res.status(401).json({ ok: false, message: GENERIC_REJECTION });
    return;
  }

  const ip = clientKey(req);
  const emailKey = 'password|' + email + '|' + ip;
  const ipKey = 'password-ip|' + ip;
  if (tooManyAttempts(emailKey) || tooManyAttempts(ipKey)) {
    res.status(429).json({ ok: false, message: TOO_MANY });
    return;
  }

  try {
    // Both checks always run, so a wrong email and a wrong password take the same
    // path and get the same answer.
    const passwordOk = passwordMatches(password);
    const allowlisted = await isAllowlisted(email);

    if (!allowlisted || !passwordOk) {
      console.warn('[hr-auth] rejected password sign-in for', email);
      res.status(401).json({ ok: false, message: GENERIC_REJECTION });
      return;
    }

    clearAttempts(emailKey);
    clearAttempts(ipKey);

    const session = createSessionToken(email, { kind: 'hr' });
    const firebaseToken = await createHrToken(email).catch(() => null);
    res.status(200).json({
      ok: true,
      email,
      token: session.token,
      expiresAt: session.expiresAt,
      firebaseToken
    });
  } catch (err) {
    console.error('[hr-auth] password sign-in error:', err && err.message ? err.message : err);
    res.status(500).json({ ok: false, message: 'Could not sign you in right now. Please try again.' });
  }
}
