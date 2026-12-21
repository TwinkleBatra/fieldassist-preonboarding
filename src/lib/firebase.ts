import { initializeApp, getApps, getApp } from 'firebase/app';
import { 
  getFirestore, 
  doc, 
  setDoc, 
  getDoc, 
  collection, 
  getDocs, 
  deleteDoc,
  query,
  where,
  limit
} from 'firebase/firestore';
import { 
  getAuth, 
  signOut, 
  onAuthStateChanged, 
  signInWithCustomToken,
  User 
} from 'firebase/auth';
import { getStorage, ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import { Candidate, EmailTemplateDoc, LinksSettingsDoc } from '../types';
import { DOCUMENT_UPLOADS_ENABLED } from '../config/features';
import { reportPersistenceFailure, reportPersistenceOk } from '../services/persistenceStatus';

// Initialize Firebase App
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Initialize Firestore Database (using custom database ID if specified in config)
const customDbId = (firebaseConfig as any).firestoreDatabaseId;
export const db = customDbId && customDbId !== '(default)'
  ? getFirestore(app, customDbId)
  : getFirestore(app);

// Initialize Firebase Auth
// No Google provider: HR signs in with email + access code (see src/services/hrSessionAuth.ts).
export const auth = getAuth(app);
export { signOut, onAuthStateChanged, signInWithCustomToken, type User };

// Initialize Firebase Storage
export const storage = getStorage(app);

/**
 * Uploads a document file to Firebase Storage under candidate folder and returns the
 * download URL. Refuses when uploads are switched off, and throws on any storage error,
 * so a document is never silently dropped.
 */
export async function uploadDocumentToFirebaseStorage(
  candidateId: string,
  docType: string,
  file: File
): Promise<{ url: string; fileName: string }> {
  if (!DOCUMENT_UPLOADS_ENABLED) {
    throw new Error(
      'Document uploads are not available yet. Your HR team will collect this document directly.'
    );
  }

  const sanitizeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const storagePath = `candidates/${candidateId}/${docType}_${Date.now()}_${sanitizeName}`;
  const storageRef = ref(storage, storagePath);

  // No base64 fallback: embedding a document in the Firestore record hits the 1 MiB
  // document limit and loses the file without telling anyone. Fail loudly instead.
  const snapshot = await uploadBytes(storageRef, file);
  const downloadUrl = await getDownloadURL(snapshot.ref);
  return { url: downloadUrl, fileName: file.name };
}

/**
 * Recursively removes undefined values from an object or array so Firestore setDoc does not throw
 */
export function sanitizeForFirestore<T>(data: T): T {
  if (data === null || data === undefined) {
    return null as any;
  }
  if (Array.isArray(data)) {
    return data.map(item => sanitizeForFirestore(item)) as any;
  }
  if (typeof data === 'object' && !(data instanceof Date)) {
    const cleaned: Record<string, any> = {};
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined) {
        cleaned[key] = sanitizeForFirestore(value);
      }
    }
    return cleaned as any;
  }
  return data;
}

/**
 * Save or update full candidate record in Firestore
 */
export async function saveCandidateToFirestore(candidate: Candidate): Promise<void> {
  try {
    const candidateRef = doc(db, 'candidates', candidate.id);
    const sanitizedCandidate = sanitizeForFirestore({
      ...candidate,
      id: candidate.id,
      name: candidate.name || 'Candidate',
      email: candidate.email || '',
      updatedAt: new Date().toISOString()
    });
    await setDoc(candidateRef, sanitizedCandidate, { merge: true });
    reportPersistenceOk(candidate.id);
  } catch (err: any) {
    // Never let a cloud write fail quietly: the dashboard shows this until a write lands.
    // The record id keeps one refused background write from alarming a different candidate.
    reportPersistenceFailure(err?.message || 'Firestore rejected the write', candidate.id);
    console.error('Error saving candidate to Firestore:', err);
    throw err;
  }
}

/**
 * Direct lookup in Firestore collection candidates by accessCode or email
 * Handles trimming and case-insensitive matching
 */
export async function lookupCandidateInFirestore(queryStr: string): Promise<Candidate | null> {
  const rawQ = (queryStr || '').trim();
  if (!rawQ) return null;

  const candidateCollection = collection(db, 'candidates');

  // 1. Query by accessCode with limit(1) (supports exact, uppercase, or lowercase codes)
  const codesToTry = Array.from(new Set([rawQ.toUpperCase(), rawQ, rawQ.toLowerCase()]));
  for (const code of codesToTry) {
    try {
      const q = query(candidateCollection, where('accessCode', '==', code), limit(1));
      const snapshot = await getDocs(q);
      if (!snapshot.empty) {
        return snapshot.docs[0].data() as Candidate;
      }
    } catch {
      // Continue trying alternatives
    }
  }

  // 2. Query by registered email with limit(1)
  try {
    const qEmail = query(candidateCollection, where('email', '==', rawQ.toLowerCase()), limit(1));
    const snap = await getDocs(qEmail);
    if (!snap.empty) {
      return snap.docs[0].data() as Candidate;
    }
  } catch {
    // Fallback
  }

  // 3. Direct getDoc if the input matches candidate document ID
  try {
    const docRef = doc(db, 'candidates', rawQ);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      return docSnap.data() as Candidate;
    }
  } catch {
    // Ignore
  }

  return null;
}

/**
 * Reads one candidate document by id. This is the only candidate read a candidate
 * session is allowed to make under the locked-down rules (their uid is the id).
 */
export async function fetchCandidateById(candidateId: string): Promise<Candidate | null> {
  if (!candidateId) return null;
  try {
    const snap = await getDoc(doc(db, 'candidates', candidateId));
    if (!snap.exists()) return null;
    return snap.data() as Candidate;
  } catch (err) {
    console.warn('Could not read candidate by id:', err);
    return null;
  }
}

/**
 * Fetch all candidates from Firestore.
 * Requires authenticated HR user permissions according to security rules.
 */
export async function fetchCandidatesFromFirestore(): Promise<Candidate[] | null> {
  // If user is not authenticated, avoid attempting full-collection list which requires HR authorization
  if (!auth.currentUser) {
    return null;
  }

  try {
    const querySnapshot = await getDocs(collection(db, 'candidates'));
    if (querySnapshot.empty) return null;
    const candidates: Candidate[] = [];
    querySnapshot.forEach(docSnap => {
      candidates.push(docSnap.data() as Candidate);
    });
    return candidates;
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      console.warn('Current user does not have HR permissions to list candidates from Firestore.');
      return null;
    }
    console.error('Error fetching candidates from Firestore:', err);
    return null;
  }
}

/**
 * Delete a candidate document from Firestore
 */
export async function deleteCandidateFromFirestore(candidateId: string): Promise<void> {
  try {
    const candidateRef = doc(db, 'candidates', candidateId);
    await deleteDoc(candidateRef);
  } catch (err) {
    console.error('Error deleting candidate from Firestore:', err);
  }
}

/**
 * Fetch links dictionary from settings/links in Firestore
 */
export async function fetchLinksFromFirestore(): Promise<LinksSettingsDoc | null> {
  try {
    const linkDocRef = doc(db, 'settings', 'links');
    const snap = await getDoc(linkDocRef);
    if (snap.exists()) {
      return snap.data() as LinksSettingsDoc;
    }
    return null;
  } catch (err) {
    console.error('Error fetching settings/links from Firestore:', err);
    return null;
  }
}

/**
 * Save links dictionary to settings/links in Firestore
 */
export async function saveLinksToFirestore(links: LinksSettingsDoc): Promise<void> {
  try {
    const linkDocRef = doc(db, 'settings', 'links');
    await setDoc(linkDocRef, links, { merge: true });
  } catch (err) {
    console.error('Error saving settings/links to Firestore:', err);
    throw err;
  }
}

/**
 * Fetch all email templates from emailTemplates collection in Firestore
 */
export async function fetchEmailTemplatesFromFirestore(): Promise<Record<string, EmailTemplateDoc> | null> {
  try {
    const snap = await getDocs(collection(db, 'emailTemplates'));
    if (snap.empty) return null;
    const result: Record<string, EmailTemplateDoc> = {};
    snap.forEach(docSnap => {
      const data = docSnap.data() as EmailTemplateDoc;
      result[docSnap.id] = { ...data, id: docSnap.id };
    });
    return result;
  } catch (err) {
    console.error('Error fetching emailTemplates from Firestore:', err);
    return null;
  }
}

/**
 * Save single email template to emailTemplates collection in Firestore
 */
export async function saveEmailTemplateToFirestore(stageKey: string, template: EmailTemplateDoc): Promise<void> {
  try {
    const templateRef = doc(db, 'emailTemplates', stageKey);
    await setDoc(templateRef, {
      ...template,
      id: stageKey,
      updatedAt: new Date().toISOString()
    }, { merge: true });
  } catch (err) {
    console.error(`Error saving email template ${stageKey} to Firestore:`, err);
    throw err;
  }
}
