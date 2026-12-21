import { getSpreadsheetMeta, getValues, mapHeaders, serviceAccountEmail, findExistingRow } from './_googleSheets.js';
import { verifySessionToken } from '../auth/_hrAuth.js';

/** The portal's own session token, sent as `Authorization: Bearer <token>`. */
function bearerToken(req) {
  const header = String((req.headers && req.headers.authorization) || '');
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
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

  // Protected: read the sheet's tabs and header row and report how the portal maps onto
  // them, so the mapping can be checked before anything is written.
  const secret = (process.env.CRON_SECRET || '').trim();
  const authorised = secret && (String(req.headers.authorization || '') === `Bearer ${secret}` || String(req.headers['x-cron-secret'] || '') === secret);

  // Everything below names the HR spreadsheet, so it needs a signed-in portal session.
  // The cron secret above still works for the server-side diagnostics.
  if (!authorised && !verifySessionToken(bearerToken(req))) {
    return res.status(401).json({ status: 'error', error: 'Sign in to the portal.' });
  }
  if (String(req.query?.diag || '') === 'row') {
    if (!authorised) return res.status(401).json({ status: 'error', error: 'Not authorised' });
    try {
      const spreadsheetId = String(req.query?.id || process.env.GOOGLE_SHEET_ID || '1WZSTT6UoP_dSxWBeWOSMyXOlZPd40YWPxn5926S-v2Q');
      const meta = await getSpreadsheetMeta(spreadsheetId);
      const tab = String(req.query?.tab || '') || (meta.sheets || [])[0]?.properties?.title;
      const headers = ((await getValues(spreadsheetId, `${tab}!A1:BZ1`))[0] || []).filter(h => String(h || '').trim() !== '');
      const key = String(req.query?.key || '');
      const rowNumber = await findExistingRow(spreadsheetId, tab, headers, { accessCode: key, id: key, email: key });
      const row = rowNumber > 0 ? (await getValues(spreadsheetId, `${tab}!A${rowNumber}:BZ${rowNumber}`))[0] || [] : [];
      const filled = headers.map((header, i) => ({ header: String(header).trim(), value: row[i] === undefined ? '' : String(row[i]) }));
      return res.status(200).json({
        status: 'ok',
        tab,
        rowNumber,
        headerCount: headers.length,
        filledCount: filled.filter(f => f.value !== '').length,
        empty: filled.filter(f => f.value === '').map(f => f.header),
        cells: filled,
      });
    } catch (err) {
      return res.status(500).json({ status: 'error', error: err?.message || 'could not read the row' });
    }
  }

  if (String(req.query?.diag || '') === 'headers') {
    if (!authorised) return res.status(401).json({ status: 'error', error: 'Not authorised' });
    try {
      const spreadsheetId = String(req.query?.id || process.env.GOOGLE_SHEET_ID || '1WZSTT6UoP_dSxWBeWOSMyXOlZPd40YWPxn5926S-v2Q');
      const meta = await getSpreadsheetMeta(spreadsheetId);
      const tabs = (meta.sheets || []).map(sheet => sheet.properties?.title).filter(Boolean);
      const report = [];
      for (const tab of tabs) {
        const rows = await getValues(spreadsheetId, `${tab}!A1:BZ1`);
        const headers = (rows[0] || []).filter(h => String(h || '').trim() !== '');
        const mapped = mapHeaders(headers);
        report.push({
          tab,
          headerCount: headers.length,
          headers,
          unmatchedHeaders: mapped.unmatchedHeaders,
          unusedPortalFields: mapped.unusedPortalFields,
        });
      }
      return res.status(200).json({ status: 'ok', spreadsheetId, title: meta.properties?.title, serviceAccount: serviceAccountEmail(), tabs: report });
    } catch (err) {
      return res.status(500).json({ status: 'error', error: err?.message || 'Could not read the sheet', serviceAccount: serviceAccountEmail() });
    }
  }

  const spreadsheetId = process.env.GOOGLE_SHEET_ID || '1WZSTT6UoP_dSxWBeWOSMyXOlZPd40YWPxn5926S-v2Q';
  const webhookUrl = process.env.GOOGLE_APPS_SCRIPT_URL || 'https://script.google.com/macros/s/AKfycbxSc3zPy8ZG8YITC9rvGtw-Xk_pLhLSJrL_ot8kcSWATiM5V8Qu8jxY-s5Uei_sq5E/exec';

  return res.status(200).json({
    status: 'ok',
    config: {
      spreadsheetId,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
      webhookUrl,
      syncMode: 'webhook',
      lastSyncedAt: '',
      autoSyncEnabled: true,
    },
  });
}
