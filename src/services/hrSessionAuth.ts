/**
 * HR sign-in with email + access code.
 *
 * The code is checked by the server (api/auth/sign-in.js), which returns a signed
 * session token. The token is kept in localStorage so the device stays signed in
 * until it expires, and it is re-checked against the server on load.
 */

import { auth, signInWithCustomToken, signOut as firebaseSignOut } from '../lib/firebase';

const STORAGE_KEY = 'fa_hr_session_v1';

export interface HRSession {
  email: string;
  token: string;
  expiresAt: string;
}

function persist(session: HRSession): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Private mode or storage disabled: the session simply will not survive a reload.
  }
}

export function getStoredHRSession(): HRSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HRSession;
    if (!parsed || !parsed.token || !parsed.email) return null;
    if (parsed.expiresAt && new Date(parsed.expiresAt).getTime() < Date.now()) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function signOutHR(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  // Drop the Firebase session as well, otherwise Firestore keeps an identity around.
  firebaseSignOut(auth).catch(() => {});
}

/**
 * Exchanges the server's custom token for a real Firebase session. Firestore rules
 * recognise HR by the email claim on that session.
 */
async function establishFirebaseSession(firebaseToken?: string): Promise<boolean> {
  if (!firebaseToken) return false;
  try {
    await signInWithCustomToken(auth, firebaseToken);
    return true;
  } catch (err) {
    console.warn('Firebase session could not be established:', err);
    return false;
  }
}

/** Asks the server to email a 6-digit code to an approved HR address. */
export async function requestHRCode(email: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const res = await fetch('/api/auth/request-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim().toLowerCase() })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, message: data?.message || `Could not send a code (HTTP ${res.status}).` };
    }
    return { ok: true, message: data?.message };
  } catch (err: any) {
    return { ok: false, message: err?.message || 'Could not reach the sign-in service.' };
  }
}

/**
 * Asks the server whether password sign-in is switched on (HR_PASSWORD set). The
 * password form is hidden entirely when it is not, so the portal behaves exactly as
 * before until that variable exists.
 */
export async function isPasswordSignInEnabled(): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/password-status', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({}));
    return Boolean(data?.enabled);
  } catch {
    return false;
  }
}

/** Turns a successful sign-in reply into a stored session. */
async function completeSignIn(data: any): Promise<{ ok: boolean; message?: string; session?: HRSession }> {
  if (!data?.token || !data?.email) {
    return { ok: false, message: data?.message || 'Sign-in failed. Please try again.' };
  }

  const session: HRSession = {
    email: data.email,
    token: data.token,
    expiresAt: data.expiresAt
  };
  persist(session);
  await establishFirebaseSession(data.firebaseToken);
  return { ok: true, session };
}

/**
 * Signs in with the shared HR password (api/auth/password-sign-in). It lands in the
 * same 30-day session as a code sign-in, so everything after it is unchanged.
 */
export async function signInHRWithPassword(
  email: string,
  password: string
): Promise<{ ok: boolean; message?: string; session?: HRSession }> {
  try {
    const res = await fetch('/api/auth/password-sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim().toLowerCase(), password })
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      return {
        ok: false,
        message: data?.message || `Sign-in failed (HTTP ${res.status}).`
      };
    }

    return await completeSignIn(data);
  } catch (err: any) {
    return {
      ok: false,
      message: err?.message || 'Could not reach the sign-in service. Check your connection and try again.'
    };
  }
}

export async function signInHRWithCode(
  email: string,
  code: string
): Promise<{ ok: boolean; message?: string; session?: HRSession }> {
  try {
    const res = await fetch('/api/auth/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim().toLowerCase(), code })
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok || !data?.token) {
      return {
        ok: false,
        message: data?.message || `Sign-in failed (HTTP ${res.status}).`
      };
    }

    return await completeSignIn(data);
  } catch (err: any) {
    return {
      ok: false,
      message: err?.message || 'Could not reach the sign-in service. Check your connection and try again.'
    };
  }
}

/**
 * Re-checks the stored token with the server. Returns the session when it is still
 * valid, null when it is not. If the server cannot be reached the stored session is
 * returned unchanged; the token is signed, so an unreachable server does not make it
 * any less valid, and the next load checks again.
 */
export async function verifyHRSession(): Promise<HRSession | null> {
  const stored = getStoredHRSession();
  if (!stored) return null;

  try {
    const res = await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: stored.token })
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok || !data?.valid) {
      signOutHR();
      return null;
    }

    const refreshed: HRSession = {
      email: data.email || stored.email,
      token: stored.token,
      expiresAt: data.expiresAt || stored.expiresAt
    };
    persist(refreshed);

    // After a reload Firebase restores its own session. If it did not, ask the server
    // for a fresh custom token so Firestore keeps working.
    if (!auth.currentUser) {
      try {
        const again = await fetch('/api/auth/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: stored.token, wantFirebaseToken: true })
        });
        const dataAgain = await again.json().catch(() => ({}));
        if (dataAgain?.firebaseToken) await establishFirebaseSession(dataAgain.firebaseToken);
      } catch {
        // ignore: the next load tries again
      }
    }

    return refreshed;
  } catch {
    return stored;
  }
}
