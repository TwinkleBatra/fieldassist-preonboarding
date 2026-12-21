import nodemailer from 'nodemailer';

/**
 * The SMTP transport.
 *
 * Two port styles have to work with nothing but environment values:
 *   465  implicit TLS from the first byte  -> secure: true
 *   587  plain connection upgraded with STARTTLS -> secure: false, requireTLS: true
 * requireTLS matters on 587: without it nodemailer will happily send the password in
 * clear text if the server never offers STARTTLS, and Microsoft 365 refuses the login
 * instead of failing on the encryption, which makes the real problem hard to see.
 */
export function smtpSettings(overrides = {}) {
  const host = (overrides.host || process.env.SMTP_HOST || 'smtp.office365.com').trim();
  const isOffice = host.includes('office365') || host.includes('outlook');
  const defaultPort = isOffice ? 587 : (host.includes('gmail') ? 465 : 587);
  const port = Number(overrides.port || process.env.SMTP_PORT) || defaultPort;
  const secure = port === 465;
  return {
    host,
    port,
    secure,
    requireTLS: !secure,
    user: (overrides.user || process.env.SMTP_USER || 'twinkle.verma@fieldassist.com').trim(),
    pass: (overrides.pass !== undefined ? String(overrides.pass) : (process.env.SMTP_PASS || '')).replace(/\s+/g, ''),
  };
}

export function createTransporter(overrides = {}) {
  const settings = smtpSettings(overrides);
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    requireTLS: settings.requireTLS,
    auth: { user: settings.user, pass: settings.pass },
    tls: { rejectUnauthorized: false },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });
}

/* ---------------------------------------------------------------------------
 * Microsoft Graph, app-only (OAuth2 client credentials).
 *
 * Three environment values switch this on: GRAPH_TENANT_ID, GRAPH_CLIENT_ID and
 * GRAPH_CLIENT_SECRET. When all three are present Graph is the preferred sender and
 * SMTP is not tried at all. When any is missing, the SMTP path below behaves exactly
 * as it did before.
 *
 * A Graph failure is never swapped for a quiet SMTP attempt: a token or send failure
 * comes back as one plain sentence that HR can read and act on.
 * ------------------------------------------------------------------------- */

const GRAPH_SCOPE = 'https://graph.microsoft.com/.default';
const DEFAULT_GRAPH_SENDER = 'twinkle.verma@fieldassist.com';
const DEFAULT_SENDER_NAME = 'Twinkle Verma - FieldAssist HR';
const GRAPH_TIMEOUT_MS = 20000;

export function graphSettings() {
  const tenantId = (process.env.GRAPH_TENANT_ID || '').trim();
  const clientId = (process.env.GRAPH_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GRAPH_CLIENT_SECRET || '').trim();
  const sender = (process.env.GRAPH_SENDER || DEFAULT_GRAPH_SENDER).trim();
  const missing = [];
  if (!tenantId) missing.push('GRAPH_TENANT_ID');
  if (!clientId) missing.push('GRAPH_CLIENT_ID');
  if (!clientSecret) missing.push('GRAPH_CLIENT_SECRET');
  return { tenantId, clientId, clientSecret, sender, configured: missing.length === 0, missing };
}

/** The sending identity: the Graph mailbox, with EMAIL_FROM's display name kept. */
function senderIdentity(sender) {
  const configuredFrom = (process.env.EMAIL_FROM || '').trim();
  const angled = configuredFrom.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  const displayName = (angled && angled[1].trim()) || DEFAULT_SENDER_NAME;
  return { address: sender, displayName, fromEmail: `"${displayName}" <${sender}>` };
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function shortText(text, limit = 180) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > limit ? `${clean.slice(0, limit - 1)}...` : clean;
}

function aadstsCode(payload) {
  const found = String(payload?.error_description || '').match(/AADSTS\d+/);
  if (found) return found[0];
  const numeric = Array.isArray(payload?.error_codes) ? payload.error_codes[0] : null;
  return numeric ? `AADSTS${numeric}` : '';
}

/** Why a token request failed, in one sentence, with the code IT will ask for. */
function tokenFailureReason(status, payload) {
  const code = aadstsCode(payload);
  const known = {
    AADSTS7000215: 'Microsoft rejected the client secret (AADSTS7000215). The secret is wrong, has expired, or was rotated: put the current secret in Vercel as GRAPH_CLIENT_SECRET.',
    AADSTS7000222: 'The client secret has expired (AADSTS7000222). Create a new secret on the app registration and put it in Vercel as GRAPH_CLIENT_SECRET.',
    AADSTS700016: 'The application (client) ID was not found in that directory (AADSTS700016). Check GRAPH_CLIENT_ID and GRAPH_TENANT_ID against the app registration.',
    AADSTS90002: 'That directory (tenant) ID does not exist (AADSTS90002). Check GRAPH_TENANT_ID.',
    AADSTS900023: 'That directory (tenant) ID does not exist (AADSTS900023). Check GRAPH_TENANT_ID.',
    AADSTS500011: 'Microsoft Graph is not present in that tenant, so no Graph token can be issued (AADSTS500011). IT needs to add the Microsoft Graph service principal to the tenant.',
    AADSTS50001: 'Microsoft Graph is not present in that tenant (AADSTS50001). IT needs to add the Microsoft Graph service principal.',
    AADSTS7000218: 'The token request arrived without a usable client secret (AADSTS7000218). Check GRAPH_CLIENT_SECRET in Vercel.',
    AADSTS50126: 'The tenant refused the credentials (AADSTS50126). Check the client secret with IT.',
  };
  if (code && known[code]) return known[code];
  const detail = shortText(payload?.error_description || payload?.error || '');
  return `Microsoft sign-in refused the Graph token request (HTTP ${status}${code ? `, ${code}` : ''})${detail ? `: ${detail}` : '.'}`;
}

let graphTokenCache = { key: '', accessToken: '', expiresAt: 0 };

function tokenCacheKey(settings) {
  return `${settings.tenantId}|${settings.clientId}|${settings.clientSecret.length}`;
}

/** Get an app-only Graph token. Resolves to { ok, accessToken } or { ok: false, reason }. */
export async function getGraphToken(settings = graphSettings()) {
  if (!settings.configured) {
    const list = settings.missing.join(', ');
    return {
      ok: false,
      reason: `Microsoft Graph is switched on but ${list} ${settings.missing.length === 1 ? 'is' : 'are'} missing in Vercel, so no token could be requested and nothing was sent.`,
    };
  }

  const key = tokenCacheKey(settings);
  if (graphTokenCache.key === key && graphTokenCache.accessToken && Date.now() < graphTokenCache.expiresAt - 60000) {
    return { ok: true, accessToken: graphTokenCache.accessToken, cached: true };
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: settings.clientId,
    client_secret: settings.clientSecret,
    scope: GRAPH_SCOPE,
  });

  let res;
  try {
    res = await fetchWithTimeout(
      `https://login.microsoftonline.com/${encodeURIComponent(settings.tenantId)}/oauth2/v2.0/token`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() },
      GRAPH_TIMEOUT_MS
    );
  } catch (err) {
    const why = err?.name === 'AbortError' ? 'the request timed out' : 'the network call failed';
    return { ok: false, reason: `Could not reach Microsoft sign-in for a Graph token: ${why}. Nothing was sent.` };
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.access_token) {
    return { ok: false, reason: tokenFailureReason(res.status, payload) };
  }

  const expiresIn = Number(payload.expires_in) || 3600;
  graphTokenCache = { key, accessToken: payload.access_token, expiresAt: Date.now() + expiresIn * 1000 };
  return { ok: true, accessToken: payload.access_token, cached: false };
}

/** Why a sendMail call failed, in one sentence. */
function sendFailureReason(status, payload, sender) {
  const code = String(payload?.error?.code || '');
  const detail = shortText(payload?.error?.message || '');

  if (status === 403 || code === 'ErrorAccessDenied' || code === 'Authorization_RequestDenied') {
    return `Microsoft Graph refused the send (${code || 'HTTP 403'}): the app needs Mail.Send application permission with admin consent, and any application access policy for the app must include ${sender}.`;
  }
  if (status === 401) {
    return 'Microsoft Graph rejected the access token (HTTP 401). Check GRAPH_TENANT_ID, GRAPH_CLIENT_ID and GRAPH_CLIENT_SECRET, then try again.';
  }
  if (code === 'ErrorInvalidUser' || code === 'ResourceNotFound' || status === 404) {
    return `Microsoft Graph could not find the mailbox ${sender} (${code || 'HTTP 404'}). Check GRAPH_SENDER.`;
  }
  if (code === 'ErrorInvalidRecipients' || code === 'InvalidRecipients') {
    return 'Microsoft Graph rejected the recipient address. Check the candidate email address.';
  }
  if (code === 'MailboxNotEnabledForRESTAPI' || code === 'MailboxNotHostedInExchangeOnline') {
    return `${sender} is not a mailbox in this Microsoft 365 tenant (${code}), so Graph cannot send as it. Ask IT which mailbox the app should send from.`;
  }
  if (code === 'ErrorQuotaExceeded' || code === 'ApplicationThrottled' || status === 429) {
    return 'Microsoft Graph is throttling this app (HTTP 429). The mail was not sent; try again in a few minutes.';
  }
  if (status >= 500) {
    return `Microsoft Graph had a server error (HTTP ${status}). The mail may not have gone out; try again.`;
  }
  return `Microsoft Graph could not send the mail (HTTP ${status}${code ? `, ${code}` : ''})${detail ? `: ${detail}` : '.'}`;
}

/** Send one mail through Graph as the configured mailbox. */
export async function sendViaGraph({ toEmail, toName, subject, bodyText, bodyHtml }, settings = graphSettings()) {
  const identity = senderIdentity(settings.sender);
  const provider = `Microsoft Graph (${settings.sender})`;

  const token = await getGraphToken(settings);
  if (!token.ok) {
    console.error('[Graph] Token request failed:', token.reason);
    return { success: false, provider, fromEmail: identity.fromEmail, errorMessage: token.reason, failedAt: 'token' };
  }

  const recipientName = String(toName || '').replace(/"/g, '').trim();
  const message = {
    subject,
    body: {
      contentType: 'HTML',
      content: bodyHtml || `<pre style="font-family:inherit;white-space:pre-wrap;">${bodyText || ''}</pre>`,
    },
    toRecipients: [{ emailAddress: recipientName ? { address: toEmail, name: recipientName } : { address: toEmail } }],
    replyTo: [{ emailAddress: { address: identity.address, name: identity.displayName } }],
    from: { emailAddress: { address: identity.address, name: identity.displayName } },
  };

  let res;
  try {
    res = await fetchWithTimeout(
      `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(settings.sender)}/sendMail`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, saveToSentItems: true }),
      },
      GRAPH_TIMEOUT_MS
    );
  } catch (err) {
    const why = err?.name === 'AbortError' ? 'the request timed out' : 'the network call failed';
    const reason = `Could not reach Microsoft Graph to send the mail: ${why}.`;
    console.error('[Graph]', reason);
    return { success: false, provider, fromEmail: identity.fromEmail, errorMessage: reason, failedAt: 'send' };
  }

  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    const reason = sendFailureReason(res.status, payload, settings.sender);
    console.error('[Graph] Send failed:', reason);
    return { success: false, provider, fromEmail: identity.fromEmail, errorMessage: reason, failedAt: 'send', status: res.status };
  }

  console.log(`[Graph] Sent from ${identity.fromEmail} to ${toEmail} through Microsoft Graph.`);
  return {
    success: true,
    provider,
    fromEmail: identity.fromEmail,
    reference: `graph-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
  };
}

/** What the status route reports about the Graph sender, never the secret. */
export function graphStatus() {
  const settings = graphSettings();
  return {
    configured: settings.configured,
    sender: settings.sender,
    tenantSet: Boolean(settings.tenantId),
    clientIdSet: Boolean(settings.clientId),
    clientSecretSet: Boolean(settings.clientSecret),
    missing: settings.missing,
  };
}

export async function sendEmail({ toEmail, toName, subject, bodyText, bodyHtml }) {
  const preferred = (process.env.EMAIL_PROVIDER || '').toLowerCase().trim();

  // 0. Microsoft Graph, app-only. Preferred whenever its three values are set, so a
  //    mailbox that refuses SMTP AUTH still sends. SMTP is only reached when Graph is
  //    not configured; a Graph failure is reported as it is rather than retried over
  //    SMTP, so a real problem stays visible instead of being papered over.
  const graph = graphSettings();
  if (graph.configured) {
    return sendViaGraph({ toEmail, toName, subject, bodyText, bodyHtml }, graph);
  }

  const host = (process.env.SMTP_HOST || 'smtp.office365.com').trim();
  const smtpUser = (process.env.SMTP_USER || 'twinkle.verma@fieldassist.com').trim();
  const rawPass = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
  const smtpPass = rawPass;
  const hasSmtp = Boolean(smtpUser && smtpPass);
  const hasResend = Boolean(process.env.RESEND_API_KEY);

  // 1. SMTP Priority (Microsoft 365 Outlook or Google Workspace)
  if (hasSmtp && preferred !== 'resend') {
    try {
      const transporter = createTransporter();
      const isOutlook = host.includes('office365') || host.includes('outlook');
      
      // Best-practice anti-spam sender formatting
      const senderDisplayName = 'Twinkle Verma - FieldAssist HR';
      const fromFormatted = process.env.EMAIL_FROM || `"${senderDisplayName}" <twinkle.verma@fieldassist.com>`;
      const recipientFormatted = toName ? `"${toName.replace(/"/g, '')}" <${toEmail}>` : toEmail;
      
      const customMessageId = `<fa-onboard-${Date.now()}-${Math.random().toString(36).substring(2, 8)}@fieldassist.com>`;

      const info = await transporter.sendMail({
        from: fromFormatted,
        to: recipientFormatted,
        replyTo: `"${senderDisplayName}" <twinkle.verma@fieldassist.com>`,
        subject,
        text: bodyText,
        html: bodyHtml,
        messageId: customMessageId,
        date: new Date(),
        headers: {
          'X-Mailer': 'FieldAssist HR Onboarding Portal',
          'X-Entity-Ref-ID': customMessageId,
          'Feedback-ID': 'FieldAssist:HR-Onboarding:fieldassist.com',
          'Organization': 'FieldAssist'
        }
      });

      console.log(`[SMTP] Sent from ${fromFormatted} to ${toEmail} via ${host}. Message ID: ${info.messageId || customMessageId}`);

      return {
        success: true,
        provider: isOutlook ? `Microsoft 365 Outlook SMTP (${smtpUser})` : `Google Workspace SMTP (${smtpUser})`,
        fromEmail: fromFormatted,
        messageId: info.messageId || customMessageId,
      };
    } catch (err) {
      console.error('SMTP send error:', err);
      if (!hasResend) {
        let friendly = err.message || 'SMTP delivery failed';
        const isOutlook = host.includes('office365') || host.includes('outlook');
        if (err.code === 'EAUTH') {
          friendly = isOutlook
            ? 'Microsoft 365 Authentication failed: Please verify your Microsoft password or App Password.'
            : 'Google SMTP Authentication failed: Please verify your Google email and 16-character App Password.';
        }
        return {
          success: false,
          provider: `SMTP (${process.env.SMTP_HOST || 'smtp.gmail.com'})`,
          errorMessage: friendly,
        };
      }
      console.warn('Google SMTP failed, falling back to Resend API...');
    }
  }

  // 2. Resend API Flow (Used if SMTP is not configured or if EMAIL_PROVIDER=resend)
  if (hasResend) {
    try {
      const fromEmail = process.env.EMAIL_FROM || 'Twinkle Verma - FieldAssist HR <twinkle.verma@fieldassist.com>';
      const isSandboxDomain = fromEmail.includes('@resend.dev');

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [toEmail],
          subject,
          text: bodyText,
          html: bodyHtml,
          reply_to: 'twinkle.verma@fieldassist.com',
        }),
      });

      const resData = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          success: false,
          provider: 'Resend API',
          fromEmail,
          errorMessage: resData.message || `Resend returned ${res.status}`,
        };
      }

      return {
        success: true,
        provider: isSandboxDomain ? 'Resend API (onboarding@resend.dev - Sandbox)' : `Resend API (${fromEmail})`,
        fromEmail,
        isSandboxWarning: isSandboxDomain,
        messageId: resData.id,
      };
    } catch (err) {
      return { success: false, provider: 'Resend API', errorMessage: err.message };
    }
  }

  return {
    success: false,
    provider: 'None Configured',
    errorMessage: 'No email credentials configured. Please configure SMTP_USER & SMTP_PASS in Vercel Environment Variables to send directly from your Google Workspace account.',
  };
}
