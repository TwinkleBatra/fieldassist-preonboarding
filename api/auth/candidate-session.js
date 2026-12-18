/**
 * POST /api/auth/candidate-session  { code }
 *
 * Turns a candidate access code into a session that is bound to that one candidate
 * id. The lookup happens here against Firestore, so the browser cannot claim to be
 * a candidate it does not hold the code for.
 *
 * Needs FIREBASE_SERVICE_ACCOUNT_JSON. Without it the endpoint answers 503 and the
 * app keeps the old local behaviour, so candidates are never locked out by a
 * missing server credential.
 */

import { parseBody, sessionConfigured, createSessionToken, tooManyAttempts, clientKey } from './_hrAuth.js';
import { createCandidateToken, getAdminDb } from './_firebaseAdmin.js';

const DEFAULT_FIRESTORE_DATABASE = '(default)';

async function findCandidateByAccessCode(code) {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) return { configured: false };

  let credentials;
  try {
    credentials = JSON.parse(raw);
  } catch {
    return { configured: false };
  }

  const { google } = await import('googleapis');
  const authClient = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/datastore']
  });
  const client = await authClient.getClient();
  const accessToken = await client.getAccessToken();
  const token = typeof accessToken === 'string' ? accessToken : accessToken?.token;
  if (!token) return { configured: false };

  const projectId = process.env.FIREBASE_PROJECT_ID || credentials.project_id;
  const databaseId = process.env.FIREBASE_FIRESTORE_DATABASE || DEFAULT_FIRESTORE_DATABASE;
  const url =
    'https://firestore.googleapis.com/v1/projects/' +
    encodeURIComponent(projectId) +
    '/databases/' +
    encodeURIComponent(databaseId) +
    '/documents:runQuery';

  const runQuery = async (field, value) => {
    const query = {
      structuredQuery: {
        from: [{ collectionId: 'candidates' }],
        where: {
          fieldFilter: {
            field: { fieldPath: field },
            op: 'EQUAL',
            value: { stringValue: value }
          }
        },
        limit: 1
      }
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(query),
      signal: AbortSignal.timeout(5000)
    });

    if (!res.ok) throw new Error('Candidate lookup failed (HTTP ' + res.status + ')');
    const rows = await res.json();
    return (Array.isArray(rows) ? rows.find((row) => row.document)?.document : null) || null;
  };

  // The sign-in form lowercases what is typed, while generated codes are uppercase
  // (FA-XXXXXXXX) and Firestore compares strings exactly. Try the code as typed and in
  // both cases, then the same value as an email, which is what the field promises.
  const variants = [...new Set([code, code.toUpperCase(), code.toLowerCase()])];
  let doc = null;
  for (const variant of variants) {
    doc = await runQuery('accessCode', variant);
    if (doc) break;
  }
  if (!doc && code.includes('@')) {
    doc = await runQuery('email', code.toLowerCase());
  }
  if (!doc) return { configured: true, candidate: null };

  const id = (doc.name || '').split('/').pop();
  const fields = doc.fields || {};

  // The verified profile itself comes back with the session, so the browser never has to
  // read the candidate document directly (which the security rules refuse anyway).
  let profile = null;
  try {
    const db = await getAdminDb();
    if (db) {
      const snapshot = await db.collection('candidates').doc(id).get();
      if (snapshot.exists) profile = { id, ...snapshot.data() };
    }
  } catch (err) {
    console.warn('Could not read the candidate profile for the session:', err?.message || err);
  }

  return {
    configured: true,
    candidate: {
      id,
      email: fields.email?.stringValue || '',
      accessCode: fields.accessCode?.stringValue || code,
      profile
    }
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, message: 'Method not allowed.' });
    return;
  }

  if (!sessionConfigured()) {
    res.status(500).json({ ok: false, message: 'Sign-in is not set up yet: HR_SESSION_SECRET is missing.' });
    return;
  }

  const body = parseBody(req.body);
  const code = typeof body.code === 'string' ? body.code.trim() : '';

  if (!code) {
    res.status(400).json({ ok: false, message: 'Enter your access code.' });
    return;
  }

  if (tooManyAttempts('candidate|' + clientKey(req))) {
    res.status(429).json({ ok: false, message: 'Too many attempts. Try again in 10 minutes.' });
    return;
  }

  try {
    const result = await findCandidateByAccessCode(code);

    if (!result.configured) {
      res.status(503).json({
        ok: false,
        configured: false,
        message: 'Candidate sign-in check is not set up on the server yet.'
      });
      return;
    }

    if (!result.candidate) {
      res.status(401).json({ ok: false, configured: true, message: 'That access code was not recognised.' });
      return;
    }

    const session = createSessionToken(result.candidate.email || result.candidate.id, {
      kind: 'candidate',
      candidateId: result.candidate.id
    });

    const profile = result.candidate.profile || null;

    const firebaseToken = await createCandidateToken(
      result.candidate.id,
      result.candidate.email
    ).catch(() => null);

    res.status(200).json({
      ok: true,
      configured: true,
      candidateId: result.candidate.id,
      token: session.token,
      expiresAt: session.expiresAt,
      firebaseToken,
      candidate: profile
    });
  } catch (err) {
    console.error('[hr-auth] candidate-session error:', err && err.message ? err.message : err);
    res.status(500).json({ ok: false, message: 'Could not check that code right now. Please try again.' });
  }
}
