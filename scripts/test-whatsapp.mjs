/**
 * Rules test for the WhatsApp reminders. Plain node, no Firestore, no provider.
 *
 *   node scripts/test-whatsapp.mjs
 *
 * It checks the parts that decide whether a real person gets a real message: the number
 * cleanup, the stage dates, the on/off switch, and that a second run never sends twice.
 */
import assert from 'node:assert/strict';
import { addDays } from '../api/emails/_schedule.js';
import {
  normalizeWhatsAppNumber,
  whatsappNumberFor,
  buildTemplateParams,
  whatsappStatus,
} from '../api/emails/_whatsapp.js';
import { runDueWhatsApp } from '../api/emails/_whatsappRun.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

async function checkAsync(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

function deepMerge(target, patch) {
  Object.keys(patch).forEach(key => {
    const value = patch[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      target[key] = deepMerge(target[key] && typeof target[key] === 'object' ? target[key] : {}, value);
    } else {
      target[key] = value;
    }
  });
  return target;
}

/** A Firestore stand-in with the two methods the run uses. */
function makeDb({ candidates = [], settings = {} } = {}) {
  const data = new Map();
  data.set('candidates', new Map(candidates.map(c => [c.id, structuredClone(c)])));
  data.set('settings', new Map(Object.entries(settings).map(([k, v]) => [k, structuredClone(v)])));

  return {
    data,
    collection(name) {
      const rows = data.get(name) || new Map();
      return {
        get: async () => ({
          docs: [...rows.entries()].map(([id, value]) => ({ id, data: () => structuredClone(value) })),
        }),
        doc(id) {
          return {
            get: async () => ({ exists: rows.has(id), data: () => structuredClone(rows.get(id)) }),
            set: async (patch, options = {}) => {
              const existing = rows.get(id) || {};
              const next = options.merge ? deepMerge(structuredClone(existing), patch) : structuredClone(patch);
              rows.set(id, next);
            },
          };
        },
      };
    },
    candidate: (id) => data.get('candidates').get(id),
  };
}

const TODAY = '2026-12-21';
const JOINING_IN_10 = addDays(TODAY, 10);

function candidate(overrides = {}) {
  return {
    id: 'cand-1',
    name: 'Rahul Sharma',
    email: 'rahul@example.com',
    phone: '+91 98765 43210',
    role: 'Analyst',
    joiningDate: JOINING_IN_10,
    reportingTime: '10:00 AM',
    officeAddress: 'Plot No. 12, Sector 44, Gurugram',
    status: 'Offer Accepted',
    formStatus: 'In Progress',
    createdAt: `${addDays(TODAY, -20)}T09:00:00.000Z`,
    accessCode: 'FA-TEST1234',
    formData: { isSubmitted: false, completionPercentage: 40 },
    ...overrides,
  };
}

console.log('phone numbers');
check('a typed Indian number becomes E.164', () => {
  assert.deepEqual(normalizeWhatsAppNumber('+91 98765 43210'), { ok: true, e164: '919876543210', display: '+919876543210' });
});
check('a bare 10-digit number gets the country code', () => {
  assert.equal(normalizeWhatsAppNumber('9876543210').e164, '919876543210');
});
check('a leading zero is dropped', () => {
  assert.equal(normalizeWhatsAppNumber('098765 43210').e164, '919876543210');
});
check('an already international number is left alone', () => {
  assert.equal(normalizeWhatsAppNumber('+44 7700 900123').e164, '447700900123');
});
check('the add-candidate placeholder is refused', () => {
  const result = normalizeWhatsAppNumber('+91 98765 00000');
  assert.equal(result.ok, false);
  assert.match(result.reason, /placeholder/);
});
check('an empty number is refused', () => {
  assert.equal(normalizeWhatsAppNumber('').ok, false);
});
check('a too-short number is refused', () => {
  assert.equal(normalizeWhatsAppNumber('12345').ok, false);
});
check('a repeated digit is refused', () => {
  assert.equal(normalizeWhatsAppNumber('9999999999').ok, false);
});
check('the form number wins over the record number', () => {
  const result = whatsappNumberFor({ phone: '+91 98765 00000', formData: { phone: '9876500011' } });
  assert.equal(result.ok, true);
  assert.equal(result.e164, '919876500011');
  assert.equal(result.source, 'form');
});
check('a placeholder record number with no form number is refused', () => {
  assert.equal(whatsappNumberFor({ phone: '+91 98765 00000', formData: {} }).ok, false);
});

console.log('message content');
check('the countdown template gets the days and the date', () => {
  const params = buildTemplateParams('welcome_7d', candidate(), 'https://portal.example');
  assert.deepEqual(params, ['Rahul', '10', '31 December 2026']);
});
check('the form reminder carries the portal link with the access code', () => {
  const params = buildTemplateParams('form_reminder', candidate(), 'https://portal.example');
  assert.equal(params[0], 'Rahul');
  assert.equal(params[2], 'https://portal.example/?code=FA-TEST1234');
});
check('no provider configured means not configured', () => {
  delete process.env.WHATSAPP_PROVIDER;
  assert.equal(whatsappStatus().configured, false);
});

console.log('the run');
await checkAsync('switched off sends nothing', async () => {
  const db = makeDb({ candidates: [candidate()], settings: { whatsapp: { enabled: false } } });
  const sent = [];
  const summary = await runDueWhatsApp({ today: TODAY, db, send: async (args) => { sent.push(args); return { success: true }; } });
  assert.equal(summary.enabled, false);
  assert.equal(sent.length, 0);
  assert.equal(summary.sent.length, 0);
});

await checkAsync('switched on with no provider sends nothing and says what is missing', async () => {
  delete process.env.WHATSAPP_PROVIDER;
  const db = makeDb({ candidates: [candidate()], settings: { whatsapp: { enabled: true } } });
  const sent = [];
  const summary = await runDueWhatsApp({ today: TODAY, db, send: async (args) => { sent.push(args); return { success: true }; } });
  assert.equal(summary.enabled, true);
  assert.equal(summary.configured, false);
  assert.equal(sent.length, 0);
  assert.ok(summary.missing.includes('WHATSAPP_PROVIDER'));
});

process.env.WHATSAPP_PROVIDER = 'meta';
process.env.WHATSAPP_PHONE_NUMBER_ID = '1234567890';
process.env.WHATSAPP_ACCESS_TOKEN = 'test-token';

await checkAsync('the 10-day countdown goes once, and only once', async () => {
  const db = makeDb({ candidates: [candidate()], settings: { whatsapp: { enabled: true } } });
  const sent = [];
  const send = async (args) => { sent.push(args); return { success: true, provider: 'test', messageId: 'wamid.1' }; };

  const first = await runDueWhatsApp({ today: TODAY, db, send });
  assert.equal(first.sent.length, 1);
  assert.equal(first.sent[0].stageKey, 'welcome_7d');
  assert.equal(sent[0].to, '919876543210');
  assert.equal(sent[0].templateName, 'preonboarding_countdown');

  const log = db.candidate('cand-1').whatsappAutomation.stages.welcome_7d;
  assert.equal(log.status, 'Sent');
  assert.equal(log.recipientPhone, '+919876543210');

  const second = await runDueWhatsApp({ today: TODAY, db, send });
  assert.equal(second.sent.length, 0);
  assert.equal(sent.length, 1, 'a second run must not send the same stage again');
});

await checkAsync('an email already sent does not stop the WhatsApp message', async () => {
  const db = makeDb({
    candidates: [candidate({ emailAutomation: { stages: { welcome_7d: { status: 'Sent' } } } })],
    settings: { whatsapp: { enabled: true } },
  });
  const sent = [];
  const summary = await runDueWhatsApp({ today: TODAY, db, send: async (a) => { sent.push(a); return { success: true }; } });
  assert.equal(summary.sent.length, 1);
  assert.equal(sent.length, 1);
});

await checkAsync('a failure is written to the candidate and reported', async () => {
  const db = makeDb({ candidates: [candidate()], settings: { whatsapp: { enabled: true } } });
  const summary = await runDueWhatsApp({
    today: TODAY,
    db,
    send: async () => ({ success: false, provider: 'meta', errorCode: 'TOKEN_INVALID', errorMessage: 'The WhatsApp access token is invalid or expired.' }),
  });
  assert.equal(summary.sent.length, 0);
  assert.equal(summary.failed.length, 1);
  assert.equal(summary.failed[0].errorCode, 'TOKEN_INVALID');
  const log = db.candidate('cand-1').whatsappAutomation.stages.welcome_7d;
  assert.equal(log.status, 'Failed');
  assert.match(log.errorMessage, /token is invalid/);
});

await checkAsync('a candidate with no usable number is skipped and named', async () => {
  const db = makeDb({
    candidates: [candidate({ phone: '+91 98765 00000', formData: {} })],
    settings: { whatsapp: { enabled: true } },
  });
  const sent = [];
  const summary = await runDueWhatsApp({ today: TODAY, db, send: async (a) => { sent.push(a); return { success: true }; } });
  assert.equal(sent.length, 0);
  assert.match(summary.skipped[0].reason, /no usable WhatsApp number/);
});

await checkAsync('the form reminder goes at 8 days out while the form is open', async () => {
  // Joining in 8 days: the reminder date is today, and no countdown is due today, so the
  // reminder is the only message.
  const eightDays = addDays(TODAY, 8);
  const db = makeDb({
    candidates: [candidate({ joiningDate: eightDays, formStatus: 'In Progress', createdAt: `${TODAY}T08:00:00.000Z` })],
    settings: { whatsapp: { enabled: true } },
  });
  const sent = [];
  const summary = await runDueWhatsApp({ today: TODAY, db, send: async (a) => { sent.push(a); return { success: true }; } });
  assert.equal(summary.sent.length, 1);
  assert.equal(sent[0].stageKey, 'form_reminder');
  assert.equal(sent[0].params[2], 'https://fieldassist-preonboarding-field-assist-hr.vercel.app/?code=FA-TEST1234');

  const again = await runDueWhatsApp({ today: TODAY, db, send: async (a) => { sent.push(a); return { success: true }; } });
  assert.equal(again.sent.length, 0);
  assert.equal(sent.length, 1);
});

await checkAsync('a complete form gets no reminder', async () => {
  const eightDays = addDays(TODAY, 8);
  const db = makeDb({
    candidates: [candidate({ joiningDate: eightDays, formStatus: 'Submitted', createdAt: `${TODAY}T08:00:00.000Z`, formData: { isSubmitted: true, completionPercentage: 100 } })],
    settings: { whatsapp: { enabled: true } },
  });
  const sent = [];
  await runDueWhatsApp({ today: TODAY, db, send: async (a) => { sent.push(a); return { success: true }; } });
  assert.equal(sent.length, 0, 'a submitted form is not reminded');
});

await checkAsync('a complete form still gets the countdown', async () => {
  const db = makeDb({
    candidates: [candidate({ formStatus: 'Submitted', formData: { isSubmitted: true, completionPercentage: 100 } })],
    settings: { whatsapp: { enabled: true } },
  });
  const sent = [];
  const summary = await runDueWhatsApp({ today: TODAY, db, send: async (a) => { sent.push(a); return { success: true }; } });
  assert.equal(summary.sent.length, 1);
  assert.equal(sent[0].stageKey, 'welcome_7d');
});

await checkAsync('a missed countdown is caught up once, not twice', async () => {
  // Joining in 6 days and added three weeks ago: the 10-day and 7-day stages are both
  // late, so both go out on the next run, once.
  const db = makeDb({
    candidates: [candidate({ joiningDate: addDays(TODAY, 6) })],
    settings: { whatsapp: { enabled: true } },
  });
  const sent = [];
  const first = await runDueWhatsApp({ today: TODAY, db, send: async (a) => { sent.push(a); return { success: true }; } });
  assert.equal(first.sent.length, 2);
  const second = await runDueWhatsApp({ today: TODAY, db, send: async (a) => { sent.push(a); return { success: true }; } });
  assert.equal(second.sent.length, 0);
  assert.equal(sent.length, 2);
});

await checkAsync('the details message goes on the last working day before joining', async () => {
  // Joining Monday 4 January 2027 -> details go Friday 1 January.
  const db = makeDb({
    candidates: [candidate({ joiningDate: '2027-01-04', createdAt: '2026-12-01T09:00:00.000Z' })],
    settings: { whatsapp: { enabled: true } },
  });
  const sent = [];
  await runDueWhatsApp({ today: '2027-01-01', db, send: async (a) => { sent.push(a); return { success: true }; } });
  const details = sent.find(s => s.stageKey === 'day1_1d');
  assert.ok(details, 'the details message goes on the Friday');
  assert.equal(details.templateName, 'preonboarding_details');

  const onTheDay = await runDueWhatsApp({ today: '2027-01-04', db, send: async (a) => { sent.push(a); return { success: true }; } });
  assert.equal(onTheDay.sent.length, 0, 'nothing goes on the joining day itself');
});

await checkAsync('a cancelled candidate gets nothing', async () => {
  const db = makeDb({ candidates: [candidate({ status: 'Offer Cancelled' })], settings: { whatsapp: { enabled: true } } });
  const sent = [];
  const summary = await runDueWhatsApp({ today: TODAY, db, send: async (a) => { sent.push(a); return { success: true }; } });
  assert.equal(sent.length, 0);
  assert.match(summary.skipped[0].reason, /not active/);
});

console.log(`\n${passed} checks passed`);
