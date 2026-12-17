/**
 * GET /api/auth/password-status
 *
 * Tells the sign-in page whether to show the password form at all. It only reports
 * whether HR_PASSWORD is set on the server; the value itself never leaves the
 * server, so this route is safe to call before anyone signs in.
 */

import { passwordSignInEnabled, sessionConfigured } from './_hrAuth.js';

export default function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ ok: false, message: 'Method not allowed.' });
    return;
  }

  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    ok: true,
    enabled: passwordSignInEnabled(),
    sessionConfigured: sessionConfigured()
  });
}
