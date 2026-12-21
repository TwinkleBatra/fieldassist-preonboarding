import React, { useEffect, useState } from 'react';
import { MessageCircle, CheckCircle2, AlertCircle, Clock, Settings, Send, Loader2, PhoneOff } from 'lucide-react';
import { Candidate, WhatsAppStageKey, WhatsAppStageLog } from '../../types';
import {
  WHATSAPP_STAGE_LABELS,
  dispatchCandidateWhatsApp,
} from '../../services/whatsappDispatcherService';
import {
  WhatsAppProviderStatus,
  fetchWhatsAppProviderStatus,
  getWhatsAppSettings,
  hydrateWhatsAppSettings,
} from '../../services/whatsappSettings';

interface WhatsAppAutomationSectionProps {
  candidate: Candidate;
  onCandidateUpdated: () => void;
}

const STAGE_ORDER: WhatsAppStageKey[] = ['welcome_7d', 'culture_5d', 'comm_3d', 'day1_1d', 'form_reminder'];

const STAGE_WHEN: Record<WhatsAppStageKey, string> = {
  welcome_7d: '10 days before joining',
  culture_5d: '7 days before joining',
  comm_3d: '5 days before joining',
  day1_1d: 'Last working day before joining',
  form_reminder: '8, 6 and 3 days before joining, while the form is open',
};

/**
 * The WhatsApp card on a candidate.
 *
 * It answers three questions at a glance: is WhatsApp switched on, can it actually send,
 * and what has this candidate been sent. When it cannot send it says why, in the place
 * HR is already looking, instead of failing quietly in a cron log.
 */
export const WhatsAppAutomationSection: React.FC<WhatsAppAutomationSectionProps> = ({ candidate, onCandidateUpdated }) => {
  const [enabled, setEnabled] = useState<boolean>(getWhatsAppSettings().enabled);
  const [provider, setProvider] = useState<WhatsAppProviderStatus | null>(null);
  const [sendingStage, setSendingStage] = useState<WhatsAppStageKey | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    hydrateWhatsAppSettings().then(fresh => {
      if (alive) setEnabled(fresh.enabled);
    });
    fetchWhatsAppProviderStatus().then(status => {
      if (alive) setProvider(status);
    });
    return () => { alive = false; };
  }, []);

  const showToast = (type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 6000);
  };

  const handleSend = async (stageKey: WhatsAppStageKey) => {
    if (!window.confirm(`Send the "${WHATSAPP_STAGE_LABELS[stageKey]}" WhatsApp message to ${candidate.name} now?`)) return;
    setSendingStage(stageKey);
    try {
      const result = await dispatchCandidateWhatsApp(candidate, stageKey);
      showToast(result.success ? 'success' : 'error', result.message);
      if (result.success) onCandidateUpdated();
    } finally {
      setSendingStage(null);
    }
  };

  const stages = candidate.whatsappAutomation?.stages || {};
  const phone = String(candidate.formData?.phone || candidate.phone || '').trim();
  const canSend = enabled && Boolean(provider?.configured);

  const statusBadge = (log?: WhatsAppStageLog) => {
    if (!log) return <span className="text-[11px] font-semibold text-slate-400">Not sent</span>;
    if (log.status === 'Sent') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5" /> Sent
        </span>
      );
    }
    if (log.status === 'Failed') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700">
          <AlertCircle className="w-3.5 h-3.5" /> Failed
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
        <Clock className="w-3.5 h-3.5" /> Sending
      </span>
    );
  };

  return (
    <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex items-center gap-2">
          <MessageCircle className="w-5 h-5 text-emerald-600" />
          <div>
            <h3 className="text-sm font-bold text-slate-800">WhatsApp reminders</h3>
            <p className="text-[11px] text-slate-500">Same schedule as the emails, on WhatsApp, once a number is connected.</p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold ${
            canSend
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              : enabled
                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                : 'bg-slate-100 text-slate-600 border border-slate-200'
          }`}
        >
          {canSend ? 'On' : enabled ? 'Needs setup' : 'Off'}
        </span>
      </div>

      {!enabled && (
        <div className="flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
          <Settings className="w-4 h-4 text-slate-500 mt-0.5" />
          <p className="text-[12px] text-slate-600 leading-relaxed">
            WhatsApp reminders are switched off, so nothing is sent on this channel. Turn them on in
            <span className="font-semibold text-slate-800"> Portal Settings → WhatsApp</span> once a sender number and approved templates exist.
          </p>
        </div>
      )}

      {enabled && provider && !provider.configured && (
        <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl p-3">
          <AlertCircle className="w-4 h-4 text-amber-700 mt-0.5" />
          <div className="text-[12px] text-amber-900 leading-relaxed">
            <p className="font-semibold">Switched on, but no provider is connected yet.</p>
            <p className="mt-0.5">
              Missing in Vercel: <span className="font-mono">{provider.missing.join(', ') || 'provider settings'}</span>. Nothing will send until these are set.
            </p>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 text-[12px]">
        {phone ? (
          <span className="text-slate-700">
            Number on record: <span className="font-mono font-semibold text-slate-900">{phone}</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-rose-700 font-semibold">
            <PhoneOff className="w-4 h-4" /> No mobile number on this candidate, so WhatsApp cannot reach them.
          </span>
        )}
      </div>

      <div className="divide-y divide-slate-100">
        {STAGE_ORDER.map(stageKey => {
          const log = stages[stageKey];
          const busy = sendingStage === stageKey;
          return (
            <div key={stageKey} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[12px] font-semibold text-slate-800">{WHATSAPP_STAGE_LABELS[stageKey]}</p>
                <p className="text-[11px] text-slate-500">{STAGE_WHEN[stageKey]}</p>
                {log?.status === 'Failed' && log.errorMessage && (
                  <p className="text-[11px] text-rose-700 mt-0.5">{log.errorMessage}</p>
                )}
                {log?.status === 'Sent' && log.sentAt && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {new Date(log.sentAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    {log.recipientPhone ? ` → ${log.recipientPhone}` : ''}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {statusBadge(log)}
                <button
                  type="button"
                  onClick={() => handleSend(stageKey)}
                  disabled={!canSend || busy || !phone || log?.status === 'Sent'}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                  title={
                    !enabled
                      ? 'WhatsApp is switched off in Portal Settings'
                      : !provider?.configured
                        ? 'No WhatsApp provider is configured yet'
                        : log?.status === 'Sent'
                          ? 'Already sent'
                          : 'Send this message now'
                  }
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Send
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {toast && (
        <div
          className={`text-[12px] rounded-xl px-3 py-2 border ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
};
