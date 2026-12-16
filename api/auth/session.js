/**
 * POST /api/auth/session  { token }
 *
 * Confirms a stored session token is still valid. The client calls this on load so a
 * tampered or expired token signs the device out.
 */

import { parseBody, verifySessionToken } from './_hrAuth.js';
import { createHrToken } from './_firebaseAdmin.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, valid: false, message: 'Method not allowed.' });
    return;
  }

  const body = parseBody(req.body);
  const session = verifySessionToken(body.token);

  if (!session) {
    res.status(401).json({ ok: false, valid: false });
    return;
  }

  // The browser asks for a fresh Firebase token when Firebase did not restore its own
  // session after a reload.
  const wantsFirebaseToken = Boolean(body.wantFirebaseToken);
  const firebaseToken = wantsFirebaseToken && session.kind === 'hr'
    ? await createHrToken(session.email).catch(() => null)
    : null;

  res.status(200).json({
    ok: true,
    valid: true,
    kind: session.kind,
    email: session.email,
    candidateId: session.candidateId,
    expiresAt: session.expiresAt,
    firebaseToken
  });
}
