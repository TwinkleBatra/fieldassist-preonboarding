/**
 * Whether candidate data is actually reaching Firestore.
 *
 * The app keeps a localStorage copy, so a failed cloud write used to look exactly like a
 * successful one: the dashboard showed the candidate, and only another device noticed it
 * was missing. Every write now reports here, and the UI shows a banner while a write is
 * failing.
 *
 * Failures are kept per record. One browser can hold several candidates, and a write that
 * a signed-in candidate is not allowed to make for someone else's record is not that
 * candidate's problem: a candidate must never see "your form is not reaching FieldAssist"
 * because a background sync of an unrelated record was refused.
 */
export interface PersistenceState {
  failing: boolean;
  message: string;
  at: string;
}

const failures = new Map<string, { message: string; at: string }>();
const listeners = new Set<(state: PersistenceState) => void>();

function latestFailure(): PersistenceState {
  let newest: { message: string; at: string } | null = null;
  for (const entry of failures.values()) {
    if (!newest || entry.at > newest.at) newest = entry;
  }
  return newest
    ? { failing: true, message: newest.message, at: newest.at }
    : { failing: false, message: '', at: '' };
}

function publish() {
  const state = latestFailure();
  listeners.forEach(listener => {
    try {
      listener(state);
    } catch {
      /* a listener must never break a save */
    }
  });
}

/** `candidateId` is the record the failed write was for; '' means "not tied to one record". */
export function reportPersistenceFailure(message: string, candidateId: string = '') {
  failures.set(candidateId, { message, at: new Date().toISOString() });
  publish();
}

/** A write for this record landed, so its earlier failure is no longer true. */
export function reportPersistenceOk(candidateId: string = '') {
  if (failures.delete(candidateId)) publish();
}

/** The newest failure across every record, for the HR dashboard. */
export function getPersistenceState(): PersistenceState {
  return latestFailure();
}

/** This record's last failure, if it is still failing. */
export function getPersistenceFailure(candidateId: string): { message: string; at: string } | null {
  return failures.get(candidateId) || null;
}

/** Whether this one record's last write failed, for the candidate's own screen. */
export function isPersistenceFailing(candidateId: string): boolean {
  return failures.has(candidateId);
}

export function subscribePersistence(listener: (state: PersistenceState) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
