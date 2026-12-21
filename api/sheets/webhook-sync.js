import { getSpreadsheetMeta, upsertCandidateRow, serviceAccountEmail, getAccessToken } from './_googleSheets.js';
import { verifySessionToken } from '../auth/_hrAuth.js';

/** The portal's own session token, sent as `Authorization: Bearer <token>`. */
function bearerToken(req) {
  const header = String((req.headers && req.headers.authorization) || '');
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

export default async function handler(req, res) {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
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

    // This endpoint writes candidate rows into the HR spreadsheet, so it must only accept
    // the portal's own signed-in sessions. It used to take any POST from anywhere, which
    // let anyone who knew the URL write into the sheet.
    const session = verifySessionToken(bearerToken(req));
    if (!session) {
      return res.status(401).json({ success: false, error: 'Sign in to the portal before syncing to the sheet.' });
    }
    if (session.kind === 'candidate') {
      // A candidate session may only write the one record it belongs to, and never a batch.
      const batch = Array.isArray(body.candidates) && body.candidates.length > 0;
      const recordId = body && body.candidate && (body.candidate.id || body.candidateInternalRecordId);
      if (batch || !recordId || recordId !== session.candidateId) {
        return res.status(403).json({ success: false, error: 'A candidate can only sync their own record.' });
      }
    }

    // Preferred path: write straight into the shared sheet with the service account.
    // No Apps Script, no CORS, and a failure is returned as a failure.
    const token = await getAccessToken().catch(() => null);
    if (token) {
      const spreadsheetId = (body.spreadsheetId || process.env.GOOGLE_SHEET_ID || '1WZSTT6UoP_dSxWBeWOSMyXOlZPd40YWPxn5926S-v2Q').trim();
      const candidates = body.candidates || (body.candidate ? [body.candidate] : []);

      if (body.action === 'ping') {
        try {
          const meta = await getSpreadsheetMeta(spreadsheetId);
          return res.status(200).json({
            success: true,
            spreadsheetId,
            spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
            title: meta.properties?.title || '',
            tabs: (meta.sheets || []).map(sheet => sheet.properties?.title).filter(Boolean),
            serviceAccount: serviceAccountEmail(),
          });
        } catch (err) {
          return res.status(400).json({ success: false, error: err?.message || 'Could not open the sheet' });
        }
      }

      if (!candidates.length) {
        return res.status(400).json({ success: false, error: 'No candidate data in the request.' });
      }

      try {
        const meta = await getSpreadsheetMeta(spreadsheetId);
        const tabs = (meta.sheets || []).map(sheet => sheet.properties?.title).filter(Boolean);
        const targetTab = (process.env.GOOGLE_SHEET_TAB || '').trim() || tabs[0];
        if (!targetTab) return res.status(400).json({ success: false, error: 'The spreadsheet has no tabs to write to.' });

        const results = [];
        for (const candidate of candidates) {
          results.push(await upsertCandidateRow(spreadsheetId, targetTab, candidate));
        }
        const first = results[0] || {};
        return res.status(200).json({
          success: true,
          sheetUpdated: true,
          sheetName: first.sheetName || targetTab,
          rowNumber: results.length === 1 ? first.rowNumber : `${results.length} rows`,
          rowsWritten: results.length,
          spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
          serviceAccount: serviceAccountEmail(),
        });
      } catch (err) {
        return res.status(400).json({
          success: false,
          sheetUpdated: false,
          error: err?.message || 'The sheet write failed',
          serviceAccount: serviceAccountEmail(),
        });
      }
    }
    const targetWebhookUrl = (
      body.webhookUrl ||
      process.env.GOOGLE_APPS_SCRIPT_URL ||
      'https://script.google.com/macros/s/AKfycbxSc3zPy8ZG8YITC9rvGtw-Xk_pLhLSJrL_ot8kcSWATiM5V8Qu8jxY-s5Uei_sq5E/exec'
    ).trim();

    if (!targetWebhookUrl) {
      return res.status(400).json({
        success: false,
        error: 'Google Apps Script Webhook URL is not configured.',
      });
    }

    const scriptRes = await fetch(targetWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
    });

    const resText = await scriptRes.text();
    let scriptData = {};
    try {
      scriptData = JSON.parse(resText);
    } catch {
      scriptData = { success: scriptRes.ok, raw: resText };
    }

    return res.status(scriptRes.ok ? 200 : 400).json(scriptData);
  } catch (error) {
    console.error('Error in /api/sheets/webhook-sync serverless function:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Internal server error while syncing to Google Sheets',
    });
  }
}
