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

async function getAuthInstance() {
  const credentials = serviceAccount();
  if (!credentials) return null;

  const admin = await import('firebase-admin');
  if (!cachedApp) {
    cachedApp = admin.apps && admin.apps.length
      ? admin.app()
      : admin.initializeApp({
          credential: admin.credential.cert(credentials),
          projectId: process.env.FIREBASE_PROJECT_ID || credentials.project_id
        });
  }
  return admin.auth(cachedApp);
}

/** HR: uid is the email address, which is also what the rules look up in hrAdmins. */
export async function createHrToken(email) {
  const auth = await getAuthInstance();
  if (!auth) return null;
  return auth.createCustomToken(email, { email, role: 'hr' });
}

/** Candidate: uid is the candidate document id, so the rules can scope the session. */
export async function createCandidateToken(candidateId, email) {
  const auth = await getAuthInstance();
  if (!auth) return null;
  return auth.createCustomToken(candidateId, { candidateId, email: email || '', role: 'candidate' });
}
