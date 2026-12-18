/**
 * Google Sheets access for the portal's sync.
 *
 * The Firebase service account already in the deployment signs a JWT, exchanges it for
 * an access token with the spreadsheets scope, and then reads and writes the workbook the
 * sheet is shared with. No Apps Script, no webhook, no browser CORS, and a failure is a
 * real failure.
 */
import { createSign } from 'node:crypto';

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
let cachedToken = null;

function serviceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function serviceAccountEmail() {
  const creds = serviceAccount();
  return creds?.client_email || null;
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

export async function getAccessToken() {
  const creds = serviceAccount();
  if (!creds || !creds.private_key || !creds.client_email) return null;
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.exp - 120 > now) return cachedToken.token;

  const header = { alg: 'RS256', typ: 'JWT', kid: creds.private_key_id };
  const payload = {
    iss: creds.client_email,
    scope: SCOPE,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const assertion = `${signingInput}.${createSign('RSA-SHA256').update(signingInput).sign(creds.private_key).toString('base64url')}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error_description || data.error || `Token exchange failed (${res.status})`);
  }
  cachedToken = { token: data.access_token, exp: now + (data.expires_in || 3600) };
  return cachedToken.token;
}

async function sheetsFetch(path, init = {}) {
  const token = await getAccessToken();
  if (!token) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not configured, so the sheet cannot be written.');
  const res = await fetch(`https://sheets.googleapis.com/v4/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text.slice(0, 400) };
  }
  if (!res.ok) {
    const reason = body?.error?.message || body?.raw || `Sheets API ${res.status}`;
    const hint = res.status === 403
      ? ` Share the sheet with ${serviceAccountEmail()} as Editor and make sure the Google Sheets API is enabled on the project.`
      : '';
    throw new Error(`${reason}${hint}`);
  }
  return body;
}

export async function getSpreadsheetMeta(spreadsheetId) {
  return sheetsFetch(`spreadsheets/${spreadsheetId}?fields=properties.title,sheets.properties(title,sheetId,index)`);
}

export async function getValues(spreadsheetId, range) {
  const body = await sheetsFetch(`spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}`);
  return body.values || [];
}

export async function appendRow(spreadsheetId, range, values) {
  return sheetsFetch(
    `spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    { method: 'POST', body: JSON.stringify({ values: [values] }) }
  );
}

export async function updateRow(spreadsheetId, range, values) {
  return sheetsFetch(
    `spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    { method: 'PUT', body: JSON.stringify({ values: [values] }) }
  );
}

/* ---- portal fields mapped onto whatever headers the sheet already has ---------- */

const norm = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const docUrl = (candidate, kind) => {
  const docs = candidate.documents || [];
  const found = docs.find((doc) => {
    const name = `${doc.name || ''} ${doc.type || ''}`.toLowerCase();
    return name.includes(kind);
  });
  return found?.fileUrl || candidate.formData?.[`${kind}DocUrl`] || candidate[`${kind}DocUrl`] || '';
};

/** Every value the portal can supply, keyed by a stable field id. */
export function portalFields(candidate) {
  const fd = candidate.formData || {};
  const name = candidate.name || fd.fullName || '';
  return {
    timestamp: fd.submittedAt || candidate.updatedAt || new Date().toISOString(),
    candidateId: candidate.accessCode || candidate.id || '',
    fullName: name,
    email: candidate.email || fd.personalEmail || fd.email || '',
    phone: candidate.phone || fd.phone || '',
    joiningDate: candidate.joiningDate || fd.joiningDate || '',
    role: candidate.role || '',
    department: candidate.department || '',
    reportingManager: candidate.reportingManager || '',
    officeCity: candidate.officeCity || '',
    workMode: candidate.workMode || '',
    hrbpName: typeof candidate.hrbp === 'string' ? candidate.hrbp : candidate.hrbp?.name || '',
    hrbpEmail: typeof candidate.hrbp === 'object' ? candidate.hrbp?.email || '' : '',
    hrbpPhone: typeof candidate.hrbp === 'object' ? candidate.hrbp?.phone || '' : '',
    formStatus: candidate.formStatus || (fd.isSubmitted ? 'Submitted' : 'Not Started'),
    completion: fd.completionPercentage !== undefined ? `${fd.completionPercentage}%` : '',
    candidateStatus: candidate.status || '',
    totalExperience: fd.totalWorkExperience || (fd.totalExperienceYears !== undefined ? `${fd.totalExperienceYears} Years` : '') || candidate.totalExperience || '',
    lastEmployer: fd.previousCompany || candidate.lastEmployer || '',
    lastEmployerAndDesignation: [fd.previousCompany || candidate.lastEmployer || '', fd.previousDesignation || candidate.lastDesignation || ''].filter(Boolean).join(' - '),
    lastDesignation: fd.previousDesignation || candidate.lastDesignation || '',
    remarks: candidate.notes || fd.hrRemarks || candidate.hrRemarks || '',
    emergencyContactName: fd.emergencyContactName || '',
    emergencyContactPhone: fd.emergencyContactPhone || '',
    emergencyContactRelation: fd.emergencyContactRelation || '',
    dob: fd.dob || '',
    maritalStatus: fd.maritalStatus || '',
    spouseChild: fd.childDetails || '',
    currentAddress: fd.currentAddress || '',
    permanentAddress: fd.permanentAddress || '',
    pfOptIn: fd.pfOptIn || '',
    uan: fd.uanNumber || '',
    aadhaarNumber: fd.aadhaarNumber || '',
    aadhaarDoc: docUrl(candidate, 'aadhaar'),
    panNumber: fd.panNumber || '',
    panDoc: docUrl(candidate, 'pan'),
    photoProfessional: fd.professionalPhotoUrl || docUrl(candidate, 'professional'),
    photoCasual: fd.casualPhotoUrl || docUrl(candidate, 'casual'),
    tshirtSize: fd.tshirtSize || '',
    hobbyCommunity: fd.hobbyCommunity || '',
    passionTopic: fd.passionTopic || '',
    linkedin: fd.linkedinUrl || fd.linkedinProfile || fd.linkedin || '',
    documentStatus: candidate.documentStatus || '',
    verifiedBy: candidate.verifiedBy || '',
  };
}

/** How a sheet header is recognised. First match wins; order matters. */
const HEADER_MATCHERS = [
  { field: 'timestamp', words: ['timestamp', 'submitted', 'date added', 'created'] },
  { field: 'candidateId', words: ['candidate id', 'candidate code', 'access code'] },
  { field: 'fullName', words: ['full name', 'name of candidate', 'candidate name', 'employee name'] },
  { field: 'email', words: ['email address', 'email', 'mail id'] },
  { field: 'phone', words: ['contact number', 'phone', 'mobile'] },
  { field: 'joiningDate', words: ['date of joining', 'joining date', 'doj'] },
  { field: 'role', words: ['role', 'designation'] },
  { field: 'department', words: ['department'] },
  { field: 'reportingManager', words: ['reporting manager', 'manager'] },
  { field: 'officeCity', words: ['location', 'office', 'city', 'base'] },
  { field: 'workMode', words: ['work mode', 'remote', 'onsite'] },
  { field: 'hrbpName', words: ['hrbp name', 'hrbp', 'spoc'] },
  { field: 'hrbpEmail', words: ['hrbp email'] },
  { field: 'hrbpPhone', words: ['hrbp phone', 'hrbp contact'] },
  { field: 'formStatus', words: ['form status'] },
  { field: 'completion', words: ['completion', 'form completion'] },
  { field: 'candidateStatus', words: ['candidate status'] },
  { field: 'totalExperience', words: ['total experience', 'experience', 'years of experience'] },
  { field: 'lastEmployerAndDesignation', words: ['last employer & designation', 'employer & designation', 'last employer and designation'] },
  { field: 'lastEmployer', words: ['last employer', 'previous company', 'employer'] },
  { field: 'lastDesignation', words: ['last designation', 'previous designation'] },
  { field: 'remarks', words: ['remarks', 'hr remarks', 'notes'] },
  { field: 'emergencyContactName', words: ['emergency contact name', 'emergency name'] },
  { field: 'emergencyContactPhone', words: ['emergency contact number', 'emergency phone', 'emergency contact'] },
  { field: 'emergencyContactRelation', words: ['emergency relation', 'relation'] },
  { field: 'dob', words: ['date of birth', 'dob', 'birth'] },
  { field: 'maritalStatus', words: ['marital'] },
  { field: 'spouseChild', words: ['spouse', 'child'] },
  { field: 'currentAddress', words: ['current address'] },
  { field: 'permanentAddress', words: ['permanent address'] },
  { field: 'pfOptIn', words: ['pf', 'provident'] },
  { field: 'uan', words: ['uan'] },
  { field: 'aadhaarNumber', words: ['aadhar card no', 'aadhaar number', 'aadhar number', 'aadhar'] },
  { field: 'aadhaarDoc', words: ['aadhar card', 'aadhaar card', 'aadhar document'] },
  { field: 'panNumber', words: ['pan card no', 'pan number'] },
  { field: 'panDoc', words: ['pan card', 'pan document'] },
  { field: 'photoProfessional', words: ['professional photo', 'clear professional'] },
  { field: 'photoCasual', words: ['casual photo', 'clear casual'] },
  { field: 'hobbyCommunity', words: ['hobby', 'community activity'] },
  { field: 'passionTopic', words: ['passionate about', 'passionate'] },
  { field: 'tshirtSize', words: ['tshirt', 't shirt'] },
  { field: 'linkedin', words: ['linkedin'] },
  { field: 'documentStatus', words: ['document status'] },
  { field: 'verifiedBy', words: ['verified by', 'verified'] },
];

/**
 * Map the portal's fields onto the sheet's own headers, in the sheet's own order.
 * A header with no match stays empty; a portal field with no header is reported.
 */
export function mapHeaders(headers) {
  const columns = headers.map((header) => {
    const key = norm(header);
    if (!key) return { header, field: null };
    // The most specific phrase wins, so "HRBP / SPOC Name" never lands on Full Name.
    let best = null;
    HEADER_MATCHERS.forEach((matcher) => {
      matcher.words.forEach((word) => {
        const needle = norm(word);
        if (needle && key.includes(needle)) {
          if (!best || needle.length > best.length) best = { field: matcher.field, length: needle.length };
        }
      });
    });
    return { header, field: best ? best.field : null };
  });
  const usedFields = new Set(columns.map((column) => column.field).filter(Boolean));
  return {
    columns,
    unmatchedHeaders: columns.filter((column) => !column.field).map((column) => column.header),
    unusedPortalFields: Object.keys(portalFields({ formData: {} })).filter((field) => !usedFields.has(field)),
  };
}

/** One row, aligned to the sheet's headers. */
export function buildRow(headers, candidate) {
  const fields = portalFields(candidate);
  return mapHeaders(headers).columns.map((column) => {
    if (!column.field) return '';
    const value = fields[column.field];
    return value === undefined || value === null ? '' : String(value);
  });
}

/**
 * Row index (1-based) of the candidate already in the sheet, or 0.
 * Matches on the candidate id column when the sheet has one, and on the email address
 * otherwise, so a repeat save updates its row instead of adding a duplicate.
 */
export async function findExistingRow(spreadsheetId, tabTitle, headers, candidate) {
  const columns = mapHeaders(headers).columns;
  const idColumn = columns.findIndex((column) => column.field === 'candidateId');
  const emailColumn = columns.findIndex((column) => column.field === 'email');
  const column = idColumn >= 0 ? idColumn : emailColumn;
  if (column < 0) return 0;

  const wanted = idColumn >= 0
    ? String(candidate.accessCode || candidate.id || '').trim().toLowerCase()
    : String(candidate.email || candidate.formData?.personalEmail || candidate.formData?.email || '').trim().toLowerCase();
  if (!wanted) return 0;

  const rows = await getValues(spreadsheetId, `${tabTitle}!A2:ZZ`);
  for (let index = 0; index < rows.length; index += 1) {
    const cell = String(rows[index][column] || '').trim().toLowerCase();
    if (cell && cell === wanted) return index + 2;
  }
  return 0;
}

export function columnLetter(index) {
  let letter = '';
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

/** Write one candidate into the tab, updating the existing row when there is one. */
export async function upsertCandidateRow(spreadsheetId, tabTitle, candidate) {
  const values = await getValues(spreadsheetId, `${tabTitle}!A1:ZZ1`);
  const headers = values[0] || [];
  if (headers.length === 0) {
    throw new Error(`The tab "${tabTitle}" has no header row, so there is nothing to map onto.`);
  }
  const row = buildRow(headers, candidate);
  const existingRow = await findExistingRow(spreadsheetId, tabTitle, headers, candidate);
  const lastColumn = columnLetter(headers.length - 1);
  if (existingRow > 0) {
    await updateRow(spreadsheetId, `${tabTitle}!A${existingRow}:${lastColumn}${existingRow}`, row);
    return { sheetName: tabTitle, rowNumber: existingRow, updated: true };
  }
  const result = await appendRow(spreadsheetId, `${tabTitle}!A1:${lastColumn}1`, row);
  const updatedRange = result?.updates?.updatedRange || '';
  const match = /![A-Z]+(\d+)/.exec(updatedRange);
  return { sheetName: tabTitle, rowNumber: match ? Number(match[1]) : 'appended', updated: false };
}
