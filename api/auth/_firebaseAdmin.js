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

async function getAuthInstance() {
  const ready = await ensureApp();
  if (!ready) return null;
  // Same CommonJS story as Firestore: the modular Auth entry point is the reliable one.
  const authMod = await import('firebase-admin/auth');
  const getAuth = authMod.getAuth || (authMod.default && authMod.default.getAuth);
  if (typeof getAuth === 'function') return getAuth(ready.app);
  if (typeof ready.admin.auth === 'function') return ready.admin.auth(ready.app);
  throw new Error('firebase-admin auth entry point not available');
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
  const ready = await ensureApp();
  if (!ready) return null;
  const { getFirestore } = await adminSdk();
  return getFirestore(ready.app);
}
