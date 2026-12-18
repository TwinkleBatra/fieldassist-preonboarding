/**
 * Candidate sign-in.
 *
 * The server checks the access code against Firestore and returns a session bound to
 * that one candidate id (api/auth/candidate-session.js). Until the server credential
 * is configured it answers 503 and the app keeps its existing local check, so a
 * candidate is never locked out by a missing server setting.
 */

import { auth, signInWithCustomToken, signOut as firebaseSignOut } from '../lib/firebase';

const STORAGE_KEY = 'fa_candidate_session_v1';

export interface CandidateSession {
  candidateId: string;
  token: string;
  expiresAt: string;
  /** The verified profile, returned by the server with the session. */
  candidate?: any;
}

export type CandidateCodeResult =
  | { status: 'ok'; session: CandidateSession; candidate?: any }
  | { status: 'invalid'; message: string }
  | { status: 'unavailable'; message: string };

function persist(session: CandidateSession): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export function getCandidateSession(): CandidateSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CandidateSession;
    if (!parsed?.token || !parsed?.candidateId) return null;
    if (parsed.expiresAt && new Date(parsed.expiresAt).getTime() < Date.now()) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearCandidateSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  firebaseSignOut(auth).catch(() => {});
}

export async function verifyCandidateCode(code: string): Promise<CandidateCodeResult> {
  try {
    const res = await fetch('/api/auth/candidate-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    });
    const data = await res.json().catch(() => ({}));

    if (res.status === 503 || data?.configured === false) {
      return { status: 'unavailable', message: data?.message || 'Server check not configured.' };
    }
    if (!res.ok || !data?.token || !data?.candidateId) {
      return { status: 'invalid', message: data?.message || 'That access code was not recognised.' };
    }

    const session: CandidateSession = {
      candidateId: data.candidateId,
      token: data.token,
      expiresAt: data.expiresAt,
      candidate: data.candidate || undefined
    };
    persist(session);

    // Firebase session scoped to this candidate id, which is what the rules check.
    if (data.firebaseToken) {
      try {
        await signInWithCustomToken(auth, data.firebaseToken);
      } catch (err) {
        console.warn('Candidate Firebase session could not be established:', err);
      }
    }

    return { status: 'ok', session, candidate: data.candidate || undefined };
  } catch {
    return { status: 'unavailable', message: 'Could not reach the sign-in service.' };
  }
}
