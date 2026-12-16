/**
 * POST /api/auth/sign-in  { email, code }
 *
 * Checks the 6-digit code that was emailed to an approved HR address. A code works
 * once, expires in 10 minutes, and allows only a few wrong guesses before it is
 * burned. The allow-list is checked here, never in the browser.
 */

import {
  normalizeEmail,
  isValidEmail,
  parseBody,
  isAllowlisted,
  sessionConfigured,
  safeEqual,
  createSessionToken,
  tooManyAttempts,
  clearAttempts,
  clientKey,
  devCode
} from './_hrAuth.js';
import { readCode, writeCode, clearCode, hashCode, MAX_ATTEMPTS } from './_codeStore.js';
import { createHrToken } from './_firebaseAdmin.js';

const GENERIC_REJECTION = 'That code is not valid. Ask for a new code and try again.';

export default async function handler(req, res) {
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

  const body = parseBody(req.body);
  const email = normalizeEmail(body.email);
  const code = typeof body.code === 'string' ? body.code.trim() : '';

  if (!isValidEmail(email) || !code) {
    res.status(400).json({ ok: false, message: 'Enter your work email and the 6-digit code.' });
    return;
  }

  const attemptKey = email + '|' + clientKey(req);
  if (tooManyAttempts(attemptKey)) {
    res.status(429).json({ ok: false, message: 'Too many attempts. Ask for a new code in 10 minutes.' });
    return;
  }

  try {
    const allowlisted = await isAllowlisted(email);
    if (!allowlisted) {
      res.status(401).json({ ok: false, message: GENERIC_REJECTION });
      return;
    }

    const localCode = devCode();
    if (localCode && safeEqual(code, localCode)) {
      clearAttempts(attemptKey);
      const session = createSessionToken(email, { kind: 'hr' });
      const firebaseToken = await createHrToken(email).catch(() => null);
      res.status(200).json({
        ok: true,
        email,
        token: session.token,
        expiresAt: session.expiresAt,
        firebaseToken
      });
      return;
    }

    const record = await readCode(email);
    if (!record || record.used || record.expiresAt < Date.now() || record.attempts >= MAX_ATTEMPTS) {
      res.status(401).json({ ok: false, message: GENERIC_REJECTION });
      return;
    }

    if (!safeEqual(hashCode(code), record.codeHash)) {
      await writeCode(email, { ...record, attempts: record.attempts + 1 });
      console.warn('[hr-auth] wrong code for', email, 'attempt', record.attempts + 1);
      res.status(401).json({ ok: false, message: GENERIC_REJECTION });
      return;
    }

    // Single use: burn it before issuing the session.
    await writeCode(email, { ...record, used: true });
    await clearCode(email);
    clearAttempts(attemptKey);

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
    console.error('[hr-auth] sign-in error:', err && err.message ? err.message : err);
    res.status(500).json({ ok: false, message: 'Could not verify the code right now. Please try again.' });
  }
}
