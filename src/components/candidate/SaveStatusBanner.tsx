import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  PersistenceState,
  getPersistenceFailure,
  getPersistenceState,
  subscribePersistence,
} from '../../services/persistenceStatus';

/** The candidate this browser is signed in as, which is the only record it may write. */
function ownCandidateId(): string {
  try {
    const parsed = JSON.parse(localStorage.getItem('fa_candidate_session_v1') || 'null');
    return parsed && typeof parsed.candidateId === 'string' ? parsed.candidateId : '';
  } catch {
    return '';
  }
}

/**
 * Shown to a candidate while their own form is not reaching FieldAssist.
 *
 * The form used to say "progress saved automatically" whether or not anything left the
 * browser, so a candidate could fill and submit a form that HR never received. This banner
 * appears only when a write for this candidate's own record fails: a refused background
 * write for some other record is not this candidate's problem, and a false alarm on a real
 * candidate is worse than no banner at all.
 */
export const SaveStatusBanner: React.FC = () => {
  const [state, setState] = useState<PersistenceState>(getPersistenceState());
  const [candidateId] = useState<string>(ownCandidateId);

  useEffect(() => subscribePersistence(setState), []);

  const own = candidateId ? getPersistenceFailure(candidateId) : null;
  const failing = candidateId ? Boolean(own) : state.failing;
  const reason = candidateId ? own?.message : state.message;

  if (!failing) return null;

  return (
    <div className="bg-rose-50 border-b border-rose-200 px-4 py-3">
      <div className="max-w-7xl mx-auto flex items-start gap-2 text-rose-800">
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
        <p className="text-xs font-medium">
          <strong>Your form is not reaching FieldAssist.</strong> It is being kept only in this
          browser, so HR cannot see it and it will be lost if you switch device or clear browsing
          data. Keep this tab open and tell HR before you close it.
          {reason ? <span className="font-normal"> (Reason: {reason})</span> : null}
        </p>
      </div>
    </div>
  );
};
