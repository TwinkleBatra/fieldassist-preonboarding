import { sendEmail } from './_emailHelper.js';
import { getFullEmailContent } from './_templates.js';
import { buildTemplateParams, sendWhatsAppTemplate, whatsappNumberFor, templateNameFor } from './_whatsapp.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const { candidateData, stageKey, subjectOverride } = body;
    const channel = String(body?.channel || 'email').toLowerCase();

    if (channel === 'whatsapp') {
      // One message, through the same sender the cron uses, so a manual send and a
      // scheduled send cannot drift apart.
      const number = whatsappNumberFor(candidateData || {});
      if (!number.ok) {
        return res.status(400).json({ success: false, errorMessage: `This candidate has no usable WhatsApp number: ${number.reason}` });
      }
      const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || '';
      const protocol = req.headers['x-forwarded-proto'] || 'https';
      const origin = hostHeader ? `${protocol}://${hostHeader}` : (process.env.APP_URL || 'https://fieldassist-preonboarding-field-assist-hr.vercel.app');

      const templateName = templateNameFor(stageKey);
      const result = await sendWhatsAppTemplate({
        to: number.e164,
        stageKey,
        templateName,
        params: buildTemplateParams(stageKey, candidateData || {}, origin),
      });

      const nowIso = new Date().toISOString();
      return res.status(200).json({
        success: result.success,
        channel: 'whatsapp',
        provider: result.provider,
        errorCode: result.errorCode,
        errorMessage: result.errorMessage,
        stageLog: {
          id: `whatsapp-${candidateData?.id}-${stageKey}`,
          stageKey,
          templateName,
          targetDate: nowIso.split('T')[0],
          recipientPhone: number.display,
          recipientName: candidateData?.name,
          status: result.success ? 'Sent' : 'Failed',
          sentAt: nowIso,
          messageId: result.messageId,
          errorCode: result.errorCode,
          errorMessage: result.errorMessage,
          triggeredBy: 'hr_manual',
          provider: result.provider,
        },
      });
    }

    if (!candidateData || !candidateData.email) {
      return res.status(400).json({ success: false, errorMessage: 'Candidate data with email is required' });
    }

    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || '';
    const protocol = req.headers['x-forwarded-proto'] || 'https';
    const origin = hostHeader ? `${protocol}://${hostHeader}` : (process.env.APP_URL || 'https://fieldassist-preonboarding.vercel.app');

    const { subject, bodyText, bodyHtml } = getFullEmailContent(stageKey, candidateData, origin);

    // Subject line edited by HR in Portal Settings, when one is set.
    const finalSubject = (subjectOverride || '').trim()
      ? String(subjectOverride).replace(/{{Name}}|{{firstName}}/g, (candidateData.name || '').trim().split(' ')[0] || 'there')
      : subject;

    const dispatchResult = await sendEmail({
      toEmail: candidateData.email,
      toName: candidateData.name,
      subject: finalSubject,
      bodyText,
      bodyHtml,
    });

    const nowIso = new Date().toISOString();
    return res.status(200).json({
      success: dispatchResult.success,
      provider: dispatchResult.provider,
      errorMessage: dispatchResult.errorMessage,
      stageLog: {
        id: `email-${candidateData.id}-${stageKey}`,
        stageKey,
        stageName: finalSubject,
        daysBeforeJoining: 0,
        targetDate: nowIso.split('T')[0],
        recipientEmail: candidateData.email,
        recipientName: candidateData.name,
        subject: finalSubject,
        status: dispatchResult.success ? 'Sent' : 'Failed',
        sentAt: nowIso,
        errorMessage: dispatchResult.errorMessage,
        triggeredBy: 'hr_manual',
        provider: dispatchResult.provider,
        logs: [`[${new Date(nowIso).toLocaleTimeString()}] Sent via ${dispatchResult.provider}`]
      }
    });
  } catch (err) {
    console.error('Error in Vercel /api/emails/send-manual:', err);
    return res.status(500).json({ success: false, errorMessage: err.message || 'Server error' });
  }
}
