/**
 * Short-lived HR login codes.
 *
 * One record per email: a hash of the 6-digit code, an expiry, an attempt count and
 * a used flag, so a code works once and cannot be guessed by repetition.
 *
 * Storage: Firestore when FIREBASE_SERVICE_ACCOUNT_JSON is set (survives serverless
 * instances), otherwise process memory (fine for local dev, not for production).
 */

import crypto from 'node:crypto';

const COLLECTION = 'hrLoginCodes';
const DEFAULT_FIRESTORE_DATABASE = '(default)';
const TTL_MS = 10 * 60 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;

const memory = new Map();

export const CODE_TTL_MINUTES = TTL_MS / 60000;
export const MAX_ATTEMPTS = MAX_VERIFY_ATTEMPTS;

export function hashCode(code) {
  return crypto.createHash('sha256').update(String(code)).digest('hex');
}

export function generateCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

function serviceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function firestoreAccess() {
  const credentials = serviceAccount();
  if (!credentials) return null;
  const { google } = await import('googleapis');
  const authClient = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/datastore']
  });
  const client = await authClient.getClient();
  const accessToken = await client.getAccessToken();
  const token = typeof accessToken === 'string' ? accessToken : accessToken?.token;
  if (!token) return null;
  const projectId = process.env.FIREBASE_PROJECT_ID || credentials.project_id;
  if (!projectId) return null;
  const databaseId = process.env.FIREBASE_FIRESTORE_DATABASE || DEFAULT_FIRESTORE_DATABASE;
  const base =
    'https://firestore.googleapis.com/v1/projects/' +
    encodeURIComponent(projectId) +
    '/databases/' +
    encodeURIComponent(databaseId) +
    '/documents';
  return { token, base };
}

function toFirestoreFields(record) {
  return {
    fields: {
      codeHash: { stringValue: record.codeHash },
      expiresAt: { integerValue: String(record.expiresAt) },
      attempts: { integerValue: String(record.attempts) },
      used: { booleanValue: Boolean(record.used) },
      createdAt: { integerValue: String(record.createdAt) }
    }
  };
}

function fromFirestoreDoc(doc) {
  const f = doc && doc.fields;
  if (!f) return null;
  return {
    codeHash: f.codeHash?.stringValue || '',
    expiresAt: Number(f.expiresAt?.integerValue || 0),
    attempts: Number(f.attempts?.integerValue || 0),
    used: Boolean(f.used?.booleanValue),
    createdAt: Number(f.createdAt?.integerValue || 0)
  };
}

export async function saveCode(email, code) {
  const record = {
    codeHash: hashCode(code),
    expiresAt: Date.now() + TTL_MS,
    attempts: 0,
    used: false,
    createdAt: Date.now()
  };

  const fs = await firestoreAccess().catch(() => null);
  if (!fs) {
    memory.set(email, record);
    return { stored: 'memory' };
  }

  const url = fs.base + '/' + COLLECTION + '/' + encodeURIComponent(email);
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + fs.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(toFirestoreFields(record)),
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) throw new Error('Could not store login code (HTTP ' + res.status + ')');
  return { stored: 'firestore' };
}

export async function readCode(email) {
  const fs = await firestoreAccess().catch(() => null);
  if (!fs) return memory.get(email) || null;

  const url = fs.base + '/' + COLLECTION + '/' + encodeURIComponent(email);
  const res = await fetch(url, {
    headers: { Authorization: 'Bearer ' + fs.token },
    signal: AbortSignal.timeout(5000)
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Could not read login code (HTTP ' + res.status + ')');
  return fromFirestoreDoc(await res.json());
}

export async function writeCode(email, record) {
  const fs = await firestoreAccess().catch(() => null);
  if (!fs) {
    memory.set(email, record);
    return;
  }
  const url = fs.base + '/' + COLLECTION + '/' + encodeURIComponent(email);
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + fs.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(toFirestoreFields(record)),
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) throw new Error('Could not update login code (HTTP ' + res.status + ')');
}

export async function clearCode(email) {
  const fs = await firestoreAccess().catch(() => null);
  if (!fs) {
    memory.delete(email);
    return;
  }
  const url = fs.base + '/' + COLLECTION + '/' + encodeURIComponent(email);
  await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer ' + fs.token },
    signal: AbortSignal.timeout(5000)
  }).catch(() => {});
}
