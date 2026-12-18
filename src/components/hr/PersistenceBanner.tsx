import React, { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { PersistenceState, getPersistenceState, subscribePersistence } from '../../services/persistenceStatus';

/**
 * Shown while candidate changes are not reaching Firestore, so a save that only landed in
 * this browser can never look like a save.
 */
export const PersistenceBanner: React.FC = () => {
  const [state, setState] = useState<PersistenceState>(getPersistenceState());

  useEffect(() => subscribePersistence(setState), []);

  if (!state.failing) return null;

  return (
    <div className="bg-rose-50 border-b border-rose-200 px-4 py-2.5">
      <div className="max-w-7xl mx-auto flex items-start gap-2 text-rose-800">
        <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
        <p className="text-xs font-medium">
          <strong>Not saving to the cloud.</strong> This change is only in this browser and will be lost on another device.
          <span className="font-normal"> Reason: {state.message}</span>
        </p>
      </div>
    </div>
  );
};
