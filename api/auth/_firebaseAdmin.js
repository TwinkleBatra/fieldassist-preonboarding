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

/**
 * Firestore with admin rights, for server work that must read every candidate
 * (the due-email run). Returns null when the service account is missing.
 */
export async function getAdminDb() {
  const credentials = serviceAccount();
  if (!credentials) return null;
  // firebase-admin is CommonJS: the callable API sits on the namespace (cert,
  // initializeApp, getApps) and also on its default export, depending on the runtime.
  const mod = await import('firebase-admin');
  const admin = mod && typeof mod.cert === 'function' ? mod : (mod.default || mod);
  if (!cachedApp) {
    const existing = typeof admin.getApps === 'function' ? admin.getApps() : (admin.apps || []);
    cachedApp = existing && existing.length
      ? existing[0]
      : admin.initializeApp({
          credential: admin.cert(credentials),
          projectId: process.env.FIREBASE_PROJECT_ID || credentials.project_id
        });
  }
  const firestoreMod = await import('firebase-admin/firestore');
  const getFirestore = firestoreMod.getFirestore || (firestoreMod.default && firestoreMod.default.getFirestore);
  return getFirestore(cachedApp);
}
