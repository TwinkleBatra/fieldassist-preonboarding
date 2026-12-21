import { createTransporter, smtpSettings, graphSettings, getGraphToken } from './_emailHelper.js';

/**
 * GET /api/emails/verify-smtp
 *
 * Opens a real connection to the configured SMTP server and reports exactly what it
 * tried: host, port, whether TLS is implicit or STARTTLS, and the server's own answer.
 * ?host= and ?port= test a candidate setting without changing the environment.
 * No credential is ever returned.
 */
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  const overrides = {};
  if (req.query?.host) overrides.host = String(req.query.host);
  if (req.query?.port) overrides.port = Number(req.query.port);

  // When Graph is configured it is the sender, so check that instead of SMTP: one token
  // request proves the tenant, the client ID and the secret all work, without sending mail.
  const graph = graphSettings();
  if (graph.configured) {
    const token = await getGraphToken(graph);
    return res.status(200).json({
      success: Boolean(token.ok),
      provider: 'graph',
      transport: { sender: graph.sender, tenantIdSet: true, clientIdSet: true, clientSecretSet: true },
      message: token.ok
        ? `Microsoft Graph accepted the app credentials and issued a token. Mail will send as ${graph.sender}.`
        : token.reason,
    });
  }

  const settings = smtpSettings(overrides);
  const transport = {
    host: settings.host,
    port: settings.port,
    tls: settings.secure ? 'implicit TLS from the first byte (secure: true)' : 'STARTTLS required (secure: false, requireTLS: true)',
    user: settings.user,
    hasPassword: Boolean(settings.pass),
  };

  if (!settings.user || !settings.pass) {
    return res.status(200).json({
      success: false,
      transport,
      message: 'SMTP_USER and SMTP_PASS are not both set in the environment, so no connection was attempted.',
    });
  }

  try {
    const transporter = createTransporter(overrides);
    await transporter.verify();
    return res.status(200).json({
      success: true,
      transport,
      message: `Connected to ${settings.host}:${settings.port} and authenticated as ${settings.user}.`,
    });
  } catch (err) {
    return res.status(200).json({
      success: false,
      transport,
      code: err?.code || null,
      responseCode: err?.responseCode || null,
      message: err?.message || 'SMTP verification failed',
      hint: /535|5\.7\.(139|57)|Authentication unsuccessful|Basic authentication/i.test(String(err?.message || '') + String(err?.response || ''))
        ? 'Microsoft refused the login. With MFA or Security Defaults on the mailbox, SMTP AUTH with a plain password is rejected: it needs an app password on a tenant that still allows them, or OAuth2/Graph instead of SMTP.'
        : /ETIMEDOUT|ECONNECTION|ESOCKET/i.test(String(err?.code || ''))
          ? 'Could not reach the server on that port. Microsoft 365 uses 587 with STARTTLS; port 25 is usually blocked.'
          : undefined,
    });
  }
}
