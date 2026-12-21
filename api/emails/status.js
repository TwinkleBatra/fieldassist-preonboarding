import { runDueEmails, istToday } from './_dueEmails.js';
import { graphStatus } from './_emailHelper.js';
import { runDueWhatsApp } from './_whatsappRun.js';
import { whatsappStatus } from './_whatsapp.js';
import { createHrToken, getAdminDb } from '../auth/_firebaseAdmin.js';

/**
 * The daily countdown run is served from this existing route so the project stays at
 * twelve serverless functions. Vercel cron calls it with `Authorization: Bearer
 * <CRON_SECRET>`; anyone else gets the plain status payload below.
 */
function isCronCall(req) {
  const secret = (process.env.CRON_SECRET || '').trim();
  const header = String(req.headers.authorization || '');
  const direct = String(req.headers['x-cron-secret'] || '');
  if (secret) {
    return header === `Bearer ${secret}` || direct === secret;
  }
  return String(req.headers['x-vercel-cron'] || '') !== '';
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (isCronCall(req) && String(req.query?.diag || '') === 'seedTest') {
    // Creates one clearly labelled test joiner so the candidate side can be tried.
    // No email address, so the countdown run never mails anybody about it.
    try {
      const { getAdminDb } = await import('../auth/_firebaseAdmin.js');
      const db = await getAdminDb();
      if (!db) return res.status(500).json({ status: 'error', error: 'Firestore admin is not configured' });
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let code = 'FA-';
      for (let i = 0; i < 8; i += 1) code += alphabet[Math.floor(Math.random() * alphabet.length)];
      const now = new Date();
      const joining = new Date(now.getTime() + 4 * 24 * 3600 * 1000).toISOString().slice(0, 10);
      const id = `test-${Date.now()}`;
      const remote = String(req.query?.mode || '') === 'remote';
      const candidate = {
        id,
        accessCode: code,
        name: remote ? 'Test Remote Joiner (delete me)' : 'Test Joiner (delete me)',
        email: '',
        phone: '',
        role: 'Test Role',
        department: 'People & Culture',
        joiningDate: joining,
        reportingTime: '11:00 AM',
        workMode: remote ? 'Remote' : 'On-site',
        officeCity: remote ? 'Bengaluru' : 'Gurgaon',
        officeCountry: 'India',
        region: 'India',
        ...(remote
          ? { remoteCity: 'Bengaluru', remoteCountry: 'India', remoteTimeZone: 'IST (UTC+5:30)' }
          : { locationId: 'loc-gurgaon' }),
        status: 'Form Pending',
        formStatus: 'Not Started',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        isTestRecord: true,
        formData: {
          fullName: remote ? 'Test Remote Joiner (delete me)' : 'Test Joiner (delete me)',
          isSubmitted: false,
          completionPercentage: 0,
        },
        documents: [],
        milestones: [],
      };
      await db.collection('candidates').doc(id).set(candidate, { merge: true });
      const readBack = await db.collection('candidates').doc(id).get();
      const origin = req.headers['x-forwarded-host']
        ? `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers['x-forwarded-host']}`
        : 'https://fieldassist-preonboarding-field-assist-hr.vercel.app';
      return res.status(200).json({
        status: 'ok',
        mode: 'seed-test',
        id,
        accessCode: code,
        joiningDate: joining,
        portalUrl: `${origin}/?code=${encodeURIComponent(code)}`,
        readBackFromFirestore: readBack.exists,
      });
    } catch (err) {
      return res.status(500).json({ status: 'error', mode: 'seed-test', error: err?.message || 'could not create the test joiner' });
    }
  }

  if (isCronCall(req) && String(req.query?.diag || '') === 'sa') {
    // The service account's own address, which is what a sheet must be shared with.
    try {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      if (!raw) return res.status(200).json({ status: 'ok', mode: 'diag-sa', clientEmail: null, reason: 'FIREBASE_SERVICE_ACCOUNT_JSON is not set' });
      const parsed = JSON.parse(raw);
      return res.status(200).json({
        status: 'ok',
        mode: 'diag-sa',
        clientEmail: parsed.client_email || null,
        projectId: parsed.project_id || null,
      });
    } catch (err) {
      return res.status(500).json({ status: 'error', mode: 'diag-sa', error: err?.message || 'could not read the service account' });
    }
  }

  if (isCronCall(req) && String(req.query?.diag || '') === 'token') {
    // Proves the service account can still mint Firebase tokens and open Firestore,
    // which is what gives the browser a real identity. No secret is returned.
    try {
      const token = await createHrToken('diag@fieldassist.com');
      const db = await getAdminDb();
      const probe = db ? await db.collection('candidates').limit(1).get() : null;
      return res.status(200).json({
        status: 'ok',
        mode: 'diag',
        canMintToken: Boolean(token),
        canReadFirestore: Boolean(probe),
        candidateDocsVisible: probe ? probe.size : null,
      });
    } catch (err) {
      return res.status(500).json({ status: 'error', mode: 'diag', error: err?.message || 'diag failed' });
    }
  }

  if (isCronCall(req)) {
    const dryRun = String(req.query?.dry || '') === '1';
    try {
      const summary = await runDueEmails({ dryRun });
      // WhatsApp runs after email, on its own log. A failure here must not take the
      // email result down with it, so it is reported beside it rather than thrown.
      const whatsapp = await runDueWhatsApp({ dryRun }).catch(err => ({
        error: err?.message || 'WhatsApp run failed',
      }));
      return res.status(200).json({ status: 'ok', mode: 'countdown-cron', ...summary, whatsapp });
    } catch (err) {
      return res.status(500).json({ status: 'error', mode: 'countdown-cron', error: err?.message || 'Countdown run failed' });
    }
  }

  // Microsoft Graph is the sender whenever its three values are set, so the panel says so
  // rather than reporting an SMTP account that is no longer used.
  const graph = graphStatus();
  if (graph.configured) {
    const fromEmail = process.env.EMAIL_FROM || `"Twinkle Verma - FieldAssist HR" <${graph.sender}>`;
    return res.status(200).json({
      status: 'ok',
      serverTime: new Date().toISOString(),
      providerConfig: {
        provider: 'graph',
        hasApiKey: true,
        apiKeyName: 'Microsoft Graph (app-only send)',
        fromEmail,
        authEmail: graph.sender,
        isSandboxWarning: false,
      },
      graphConfig: graph,
      whatsappConfig: whatsappStatus(),
      note: `Sending through Microsoft Graph as ${graph.sender}. No mailbox password is stored; the app signs in with its own client credentials.`,
    });
  }

  const preferred = (process.env.EMAIL_PROVIDER || '').toLowerCase().trim();
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
  const hasSmtp = Boolean(smtpUser && (smtpPass || process.env.SMTP_HOST));
  const hasResend = Boolean(process.env.RESEND_API_KEY);

  let provider = 'none';
  let hasApiKey = false;
  let apiKeyName = undefined;
  let fromEmail = undefined;
  let isSandboxWarning = false;
  let note = '';

  if (hasSmtp && preferred !== 'resend') {
    provider = 'smtp';
    hasApiKey = true;
    apiKeyName = process.env.SMTP_HOST ? 'Custom SMTP' : 'Google Workspace SMTP';
    const senderDisplayName = 'Twinkle Verma - FieldAssist HR';
    fromEmail = process.env.EMAIL_FROM || `"${senderDisplayName}" <twinkle.verma@fieldassist.com>`;
    note = `Active via Google Workspace SMTP (${fromEmail}). Sent directly from your FieldAssist domain with 100% SPF/DKIM verification.`;
  } else if (hasResend) {
    provider = 'resend';
    hasApiKey = true;
    apiKeyName = 'RESEND_API_KEY';
    fromEmail = process.env.EMAIL_FROM || 'Twinkle Verma - FieldAssist HR <twinkle.verma@fieldassist.com>';
    if (fromEmail.includes('@resend.dev')) {
      isSandboxWarning = true;
      note = 'WARNING: Resend is sending from shared sandbox domain (onboarding@resend.dev). Email providers (Gmail/Outlook) classify this as spam. To land directly in Primary Inboxes, add SMTP_USER and SMTP_PASS (Google 16-char App Password) in Vercel.';
    } else {
      note = `Active via Resend API with verified domain sender: ${fromEmail}`;
    }
  } else {
    note = 'Email scheduling active in Simulation Mode. Configure SMTP_USER and SMTP_PASS to deliver directly via Google Workspace.';
  }

  return res.status(200).json({
    status: 'ok',
    serverTime: new Date().toISOString(),
    providerConfig: {
      provider,
      hasApiKey,
      apiKeyName,
      fromEmail,
      isSandboxWarning,
    },
    // Whether WhatsApp can send, and the template names in use. Never the token.
    whatsappConfig: whatsappStatus(),
    // Which of the three Graph values are present, and never the secret itself.
    graphConfig: graphStatus(),
    note,
  });
}
