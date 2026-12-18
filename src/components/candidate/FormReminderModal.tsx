import React from 'react';
import { X } from 'lucide-react';
import { Candidate } from '../../types';

interface FormReminderModalProps {
  candidate: Candidate;
  onOpenForm: () => void;
  onDismiss: () => void;
}

/**
 * Shown once when a candidate arrives with an unfinished pre-onboarding form. It is a
 * nudge, not a wall: one clear way into the form and a quiet way to close it.
 */
export const FormReminderModal: React.FC<FormReminderModalProps> = ({ candidate, onOpenForm, onDismiss }) => {
  const firstName = (candidate.name || '').trim().split(' ')[0] || 'there';
  const completion = candidate.formData?.completionPercentage ?? 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1c2a7a]/25">
      <div className="w-full max-w-[520px] bg-white border border-[#e0e7f8] rounded-2xl shadow-xl overflow-hidden">
        <div className="h-1 bg-[#3d4ee8]" />
        <div className="px-7 pt-7 pb-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="w-2.5 h-2.5 rounded-[3px] bg-[#3d4ee8]" />
              <span className="text-sm font-semibold text-[#1c2a7a]">FieldAssist</span>
            </div>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close"
              className="p-1.5 rounded-lg text-[#5f6b85] hover:bg-[#eef2fe] transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <h2 className="mt-6 text-[26px] sm:text-[28px] leading-tight font-semibold text-[#1c2a7a]">
            Complete your pre-onboarding, {firstName}.
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[#3d4453]">
            A few details from you, about ten minutes, and your first day stays light. You are {completion}% done.
          </p>

          <button
            type="button"
            onClick={onOpenForm}
            className="mt-7 w-full py-4 rounded-xl bg-[#3d4ee8] hover:bg-[#3241c9] text-white text-[17px] font-semibold transition cursor-pointer"
          >
            Complete my form
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="mt-3 w-full py-2.5 text-[15px] font-medium text-[#5f6b85] hover:text-[#1c2a7a] transition cursor-pointer"
          >
            I will do it later
          </button>
        </div>
      </div>
    </div>
  );
};
