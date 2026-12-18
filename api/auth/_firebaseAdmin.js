/**
 * Firebase custom tokens.
 *
 * The rules can only recognise a caller through Firebase Auth, so after the HR or
 * candidate code is verified here, the server mints a custom token the browser can
 * exchange for a real Firebase session:
 *   HR        uid = the HR email, claim email
 *   candidate uid = the candidate document id, claims email + candidateId
 *
 * Needs FIREBASE_SERVICE_ACCOUNT_JSON. Returns null when it is missing, so callers
 * can still sign the user in with the server session alone.
 */

import { createSign } from 'node:crypto';

let cachedApp = null;

function serviceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * firebase-admin ships CommonJS: depending on the runtime the API is on the module
 * namespace (cert, initializeApp, getApps) or on its default export. Normalise once so
 * every caller gets the same object, and initialise the app exactly once.
 */
async function adminSdk() {
  const mod = await import('firebase-admin');
  const admin = mod && typeof mod.cert === 'function' ? mod : (mod.default || mod);
  const firestoreMod = await import('firebase-admin/firestore');
  const getFirestore = firestoreMod.getFirestore || (firestoreMod.default && firestoreMod.default.getFirestore);
  return { admin, getFirestore };
}

async function ensureApp() {
  const credentials = serviceAccount();
  if (!credentials) return null;
  const { admin } = await adminSdk();
  if (!cachedApp) {
    const existing = typeof admin.getApps === 'function' ? admin.getApps() : (admin.apps || []);
    cachedApp = existing && existing.length
      ? existing[0]
      : admin.initializeApp({
          credential: admin.cert(credentials),
          projectId: process.env.FIREBASE_PROJECT_ID || credentials.project_id
        });
  }
  return { admin, app: cachedApp };
}

/**
 * Firebase custom tokens are plain RS256 JWTs signed with the service account key, so
 * they are minted here with node:crypto. The firebase-admin auth SDK pulls in an ESM-only
 * dependency that this runtime refuses to require, and a hand-signed token is exactly
 * what the client exchanges with signInWithCustomToken.
 */
function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function mintCustomToken(uid, claims) {
  const credentials = serviceAccount();
  if (!credentials || !credentials.private_key || !credentials.client_email) return null;
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT', kid: credentials.private_key_id };
  const payload = {
    iss: credentials.client_email,
    sub: credentials.client_email,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: now,
    exp: now + 3600,
    uid,
    claims: claims || {},
  };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signature = createSign('RSA-SHA256')
    .update(signingInput)
    .sign(credentials.private_key)
    .toString('base64url');
  return `${signingInput}.${signature}`;
}

/** HR: uid is the email address, which is also what the rules look up in hrAdmins. */
export async function createHrToken(email) {
  return mintCustomToken(email, { email, role: 'hr' });
}

/** Candidate: uid is the candidate document id, so the rules can scope the session. */
export async function createCandidateToken(candidateId, email) {
  return mintCustomToken(candidateId, { candidateId, email: email || '', role: 'candidate' });
}

/**
 * Firestore with admin rights, for server work that must read every candidate
 * (the due-email run). Returns null when the service account is missing.
 */
export async function getAdminDb() {
  const ready = await ensureApp();
  if (!ready) return null;
  const { getFirestore } = await adminSdk();
  return getFirestore(ready.app);
}
