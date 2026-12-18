/**
 * Whether candidate data is actually reaching Firestore.
 *
 * The app keeps a localStorage copy, so a failed cloud write used to look exactly like a
 * successful one: the dashboard showed the candidate, and only another device noticed it
 * was missing. Every write now reports here, and the dashboard shows a red banner while
 * the last write is failing.
 */
export interface PersistenceState {
  failing: boolean;
  message: string;
  at: string;
}

let state: PersistenceState = { failing: false, message: '', at: '' };
const listeners = new Set<(state: PersistenceState) => void>();

function publish(next: PersistenceState) {
  state = next;
  listeners.forEach(listener => {
    try {
      listener(state);
    } catch {
      /* a listener must never break a save */
    }
  });
}

export function reportPersistenceFailure(message: string) {
  publish({ failing: true, message, at: new Date().toISOString() });
}

export function reportPersistenceOk() {
  if (!state.failing) return;
  publish({ failing: false, message: '', at: new Date().toISOString() });
}

export function getPersistenceState(): PersistenceState {
  return state;
}

export function subscribePersistence(listener: (state: PersistenceState) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
