import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { PersistenceState, getPersistenceState, subscribePersistence } from '../../services/persistenceStatus';

/**
 * Shown to a candidate while their form is not reaching FieldAssist.
 *
 * The form used to say "progress saved automatically" whether or not anything left the
 * browser, so a candidate could fill and submit a form that HR never received. This banner
 * appears the moment a save fails and stays until a save actually lands.
 */
export const SaveStatusBanner: React.FC = () => {
  const [state, setState] = useState<PersistenceState>(getPersistenceState());

  useEffect(() => subscribePersistence(setState), []);

  if (!state.failing) return null;

  return (
    <div className="bg-rose-50 border-b border-rose-200 px-4 py-3">
      <div className="max-w-7xl mx-auto flex items-start gap-2 text-rose-800">
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
        <p className="text-xs font-medium">
          <strong>Your form is not reaching FieldAssist.</strong> It is being kept only in this
          browser, so HR cannot see it and it will be lost if you switch device or clear browsing
          data. Keep this tab open and tell HR before you close it.
          <span className="font-normal"> (Reason: {state.message})</span>
        </p>
      </div>
    </div>
  );
};
