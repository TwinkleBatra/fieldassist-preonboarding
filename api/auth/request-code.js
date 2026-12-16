/**
 * POST /api/auth/request-code  { email }
 *
 * Emails a 6-digit code to an approved HR address. The reply is always the same,
 * so the endpoint cannot be used to find out which emails are approved.
 */

import {
  normalizeEmail,
  isValidEmail,
  parseBody,
  isAllowlisted,
  sessionConfigured,
  tooManyAttempts,
  clientKey
} from './_hrAuth.js';
import { generateCode, saveCode, CODE_TTL_MINUTES } from './_codeStore.js';
import { sendEmail } from '../emails/_emailHelper.js';

const SAME_REPLY = {
  ok: true,
  message: 'If that address is approved for HR access, a 6-digit code is on its way.'
};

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

  if (!isValidEmail(email)) {
    res.status(400).json({ ok: false, message: 'Enter your work email address.' });
    return;
  }

  const attemptKey = 'request|' + email + '|' + clientKey(req);
  if (tooManyAttempts(attemptKey)) {
    res.status(429).json({ ok: false, message: 'Too many requests. Try again in 10 minutes.' });
    return;
  }

  try {
    const allowlisted = await isAllowlisted(email);
    if (!allowlisted) {
      res.status(200).json(SAME_REPLY);
      return;
    }

    const code = generateCode();
    await saveCode(email, code);

    // Do not let a slow or broken mail server hold the request open.
    const sendWithEmailTimeout = (payload) =>
      Promise.race([
        sendEmail(payload),
        new Promise((resolve) =>
          setTimeout(() => resolve({ success: false, errorMessage: 'Email send timed out' }), 15000)
        )
      ]);

    const dispatch = await sendWithEmailTimeout({
      toEmail: email,
      toName: 'HR Admin',
      subject: 'Your FieldAssist HR sign-in code: ' + code,
      bodyText:
        'Your FieldAssist HR sign-in code is ' + code + '.\n\n' +
        'It expires in ' + CODE_TTL_MINUTES + ' minutes and works once.\n' +
        'If you did not ask for it, you can ignore this email.',
      bodyHtml:
        '<p>Your FieldAssist HR sign-in code is:</p>' +
        '<p style="font-size:28px;font-weight:800;letter-spacing:6px;font-family:monospace">' + code + '</p>' +
        '<p>It expires in ' + CODE_TTL_MINUTES + ' minutes and works once.<br/>' +
        'If you did not ask for it, you can ignore this email.</p>'
    });

    if (!dispatch || dispatch.success === false) {
      console.error('[hr-auth] could not send login code:', dispatch && dispatch.errorMessage);
      res.status(502).json({
        ok: false,
        message: 'Could not send the email right now. Ask for a new code in a minute.'
      });
      return;
    }

    res.status(200).json(SAME_REPLY);
  } catch (err) {
    console.error('[hr-auth] request-code error:', err && err.message ? err.message : err);
    res.status(500).json({ ok: false, message: 'Could not send a code right now. Please try again.' });
  }
}
