import { Candidate, WhatsAppStageKey, WhatsAppStageLog } from '../types';
import { saveCandidate } from './candidateStorage';

/**
 * The HR "send now" path for one WhatsApp message.
 *
 * It goes through the same server route and the same sender the daily run uses, so a
 * message sent by hand reads exactly like a scheduled one, and a failure comes back with
 * the provider's own reason instead of a generic error.
 */
export interface WhatsAppDispatchResult {
  success: boolean;
  message: string;
  candidate?: Candidate;
  stageLog?: WhatsAppStageLog;
  provider?: string;
}

export const WHATSAPP_STAGE_LABELS: Record<WhatsAppStageKey, string> = {
  welcome_7d: '10 days to go',
  culture_5d: '7 days to go',
  comm_3d: '5 days to go',
  day1_1d: 'Day before joining',
  form_reminder: 'Form reminder',
};

export async function dispatchCandidateWhatsApp(
  candidate: Candidate,
  stageKey: WhatsAppStageKey
): Promise<WhatsAppDispatchResult> {
  let payload: any = null;
  try {
    const res = await fetch('/api/emails/send-manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: 'whatsapp',
        candidateId: candidate.id,
        stageKey,
        candidateData: candidate,
      }),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      const text = await res.text().catch(() => '');
      return {
        success: false,
        message: res.status === 404
          ? 'The WhatsApp route is not deployed yet. Redeploy the portal on Vercel.'
          : `WhatsApp send failed (HTTP ${res.status}): ${text.slice(0, 120)}`,
      };
    }
    payload = await res.json().catch(() => ({}));
  } catch (err: any) {
    return { success: false, message: err?.message || 'Could not reach the WhatsApp sender' };
  }

  const nowIso = new Date().toISOString();
  const log: WhatsAppStageLog = {
    id: payload?.stageLog?.id || `whatsapp-${candidate.id}-${stageKey}`,
    stageKey,
    templateName: payload?.stageLog?.templateName,
    targetDate: payload?.stageLog?.targetDate || nowIso.split('T')[0],
    recipientPhone: payload?.stageLog?.recipientPhone,
    recipientName: candidate.name,
    status: payload?.success ? 'Sent' : 'Failed',
    claimedAt: nowIso,
    sentAt: nowIso,
    messageId: payload?.stageLog?.messageId,
    errorCode: payload?.errorCode,
    errorMessage: payload?.success ? undefined : (payload?.errorMessage || 'Send failed'),
    triggeredBy: 'hr_manual',
    provider: payload?.provider,
  };

  const updatedCandidate: Candidate = {
    ...candidate,
    whatsappAutomation: {
      stages: {
        ...(candidate.whatsappAutomation?.stages || {}),
        [stageKey]: log,
      },
      lastEvaluatedAt: nowIso,
    },
  };
  // A reminder log is not a sheet column, so the sync is skipped here.
  saveCandidate(updatedCandidate, true).catch(() => {});

  return {
    success: Boolean(payload?.success),
    message: payload?.success
      ? `WhatsApp message sent to ${log.recipientPhone || 'the candidate'}`
      : `WhatsApp failed: ${payload?.errorMessage || 'Unknown error'}`,
    candidate: updatedCandidate,
    stageLog: log,
    provider: payload?.provider,
  };
}
