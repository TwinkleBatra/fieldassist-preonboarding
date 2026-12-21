/**
 * WhatsApp sending, behind one provider-agnostic door.
 *
 * Nothing here talks to a candidate until a provider is configured. The switch HR sees
 * in Portal Settings (settings/whatsapp.enabled) and the credentials in Vercel both have
 * to be present, so the feature can ship switched off and stay off until the WhatsApp
 * Business account exists.
 *
 * What the provider needs, whichever one it is:
 *   - a business phone number registered on WhatsApp (the sender), with an approved
 *     display name;
 *   - approved message templates, because a business may only start a conversation
 *     outside a 24-hour customer service window with a template. Free text is not an
 *     option for a reminder;
 *   - the recipient's opt-in. A phone number on a job application or onboarding form is
 *     the opt-in we rely on, so keep it with the candidate record.
 *
 * The Meta (Cloud API) adapter is the default. Any other provider drops in as one more
 * function in ADAPTERS, with the same input and the same result shape; nothing above
 * this file needs to change.
 */

import { firstNameOf, formatJoiningDate } from './_schedule.js';

const DEFAULT_GRAPH_VERSION = 'v23.0';

/** Numbers that are placeholders, not people. A test record must never be messaged. */
const PLACEHOLDER_NUMBERS = new Set([
  '919876500000',
  '9876500000',
  '911234567890',
  '1234567890',
  '910000000000',
  '0000000000',
]);

/**
 * The messages we send, and the template each one uses.
 *
 * The template names are what was submitted and approved in WhatsApp Manager. They can
 * be overridden per stage from Vercel, so renaming a template there does not need a code
 * change. params() returns the body variables in the order the template expects.
 */
export const WHATSAPP_STAGES = {
  welcome_7d: {
    envVar: 'WHATSAPP_TEMPLATE_COUNTDOWN',
    fallbackName: 'preonboarding_countdown',
    label: '10 days to go',
    params: ({ firstName, daysBefore, joiningDateText }) => [firstName, String(daysBefore), joiningDateText],
  },
  culture_5d: {
    envVar: 'WHATSAPP_TEMPLATE_COUNTDOWN',
    fallbackName: 'preonboarding_countdown',
    label: '7 days to go',
    params: ({ firstName, daysBefore, joiningDateText }) => [firstName, String(daysBefore), joiningDateText],
  },
  comm_3d: {
    envVar: 'WHATSAPP_TEMPLATE_COUNTDOWN',
    fallbackName: 'preonboarding_countdown',
    label: '5 days to go',
    params: ({ firstName, daysBefore, joiningDateText }) => [firstName, String(daysBefore), joiningDateText],
  },
  day1_1d: {
    envVar: 'WHATSAPP_TEMPLATE_DETAILS',
    fallbackName: 'preonboarding_details',
    label: 'Day before joining',
    params: ({ firstName, reportingTime, officeAddress }) => [firstName, reportingTime, officeAddress],
  },
  form_reminder: {
    envVar: 'WHATSAPP_TEMPLATE_REMINDER',
    fallbackName: 'preonboarding_form_reminder',
    label: 'Form reminder',
    params: ({ firstName, joiningDateText, portalUrl }) => [firstName, joiningDateText, portalUrl],
  },
};

/** The number of days a countdown stage counts down to. */
export function daysBeforeFor(stageKey) {
  const offsets = { welcome_7d: 10, culture_5d: 7, comm_3d: 5 };
  return offsets[stageKey];
}

export function templateNameFor(stageKey) {
  const stage = WHATSAPP_STAGES[stageKey];
  if (!stage) return null;
  const override = (process.env[stage.envVar] || '').trim();
  return override || stage.fallbackName;
}

/**
 * Read the provider configuration.
 *
 * provider is 'none' until WHATSAPP_PROVIDER is set, which is what keeps the feature
 * dark on a fresh deployment even if someone adds a token by mistake.
 */
export function whatsappConfig() {
  const provider = (process.env.WHATSAPP_PROVIDER || '').toLowerCase().trim();
  const graphVersion = (process.env.WHATSAPP_GRAPH_VERSION || '').trim() || DEFAULT_GRAPH_VERSION;
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const language = (process.env.WHATSAPP_TEMPLATE_LANGUAGE || '').trim() || 'en';

  const missing = [];
  if (!provider || provider === 'none') missing.push('WHATSAPP_PROVIDER');
  if (provider === 'meta' || provider === 'cloud' || provider === 'cloud-api') {
    if (!phoneNumberId) missing.push('WHATSAPP_PHONE_NUMBER_ID');
    if (!accessToken) missing.push('WHATSAPP_ACCESS_TOKEN');
  }

  const known = ['meta', 'cloud', 'cloud-api'].includes(provider);
  return {
    provider: provider || 'none',
    graphVersion,
    phoneNumberId,
    accessToken,
    language,
    missing,
    configured: known && missing.length === 0,
  };
}

/** What the portal shows about WhatsApp. Never includes the token. */
export function whatsappStatus() {
  const config = whatsappConfig();
  const templates = {};
  Object.keys(WHATSAPP_STAGES).forEach(stageKey => {
    templates[stageKey] = templateNameFor(stageKey);
  });
  return {
    provider: config.provider,
    configured: config.configured,
    missing: config.missing,
    language: config.language,
    templates,
  };
}

/** The link a candidate opens to finish their form. */
export function portalUrlFor(candidate, base) {
  const code = String(candidate?.accessCode || candidate?.id || '').trim();
  return code ? `${base}/?code=${encodeURIComponent(code)}` : base;
}

/**
 * The body variables for one stage, in the order the approved template expects them.
 * Both the cron run and the HR "send now" button build their message here, so a message
 * cannot read one way on one path and another way on the other.
 */
export function buildTemplateParams(stageKey, candidate, base) {
  const stage = WHATSAPP_STAGES[stageKey];
  if (!stage) return [];
  const joiningDate = String(candidate?.joiningDate || '').slice(0, 10);
  return stage.params({
    firstName: firstNameOf(candidate?.name),
    daysBefore: daysBeforeFor(stageKey),
    joiningDateText: formatJoiningDate(joiningDate),
    portalUrl: portalUrlFor(candidate, base),
    reportingTime: candidate?.reportingTime || '',
    officeAddress:
      candidate?.officeAddress ||
      [candidate?.remoteCity, candidate?.remoteCountry].filter(Boolean).join(', '),
  });
}

/**
 * Turn whatever is on the candidate record into an E.164 number, or say why not.
 *
 * The record holds what HR typed or what the candidate typed, which in practice is
 * "+91 98765 43210", "098765 43210", "9876543210" or an empty string with a placeholder
 * left behind by the add-candidate form. A wrong number here means a real message to a
 * stranger, so anything doubtful is refused rather than guessed.
 */
export function normalizeWhatsAppNumber(raw, defaultCountryCode = '91') {
  const input = String(raw == null ? '' : raw).trim();
  if (!input) return { ok: false, reason: 'no phone number on the candidate record' };

  const hadPlus = input.startsWith('+');
  let digits = input.replace(/[^\d]/g, '');
  if (!digits) return { ok: false, reason: `"${input}" has no digits in it` };
  if (/^(\d)\1+$/.test(digits)) {
    return { ok: false, reason: `"${input}" is a repeated digit, not a real number` };
  }

  if (digits.startsWith('00')) digits = digits.slice(2);

  if (!hadPlus) {
    if (digits.length === 11 && digits.startsWith('0')) {
      digits = defaultCountryCode + digits.slice(1);
    } else if (digits.length === 10) {
      digits = defaultCountryCode + digits;
    } else if (digits.startsWith(defaultCountryCode) && digits.length === defaultCountryCode.length + 10) {
      // already carries the country code
    } else if (digits.length < 10) {
      return { ok: false, reason: `"${input}" is too short to be a phone number` };
    }
  }

  if (digits.length < 8 || digits.length > 15) {
    return { ok: false, reason: `"${input}" is not a valid international number` };
  }
  if (PLACEHOLDER_NUMBERS.has(digits)) {
    return { ok: false, reason: 'the record still holds the placeholder number, not a real one' };
  }
  return { ok: true, e164: digits, display: `+${digits}` };
}

/**
 * The number to message for one candidate: what they typed into the form first, then
 * what HR entered when adding them. Both are checked; the first usable one wins.
 */
export function whatsappNumberFor(candidate) {
  const attempts = [
    { source: 'form', value: candidate?.formData?.phone },
    { source: 'record', value: candidate?.phone },
  ];
  const failures = [];
  for (const attempt of attempts) {
    if (!String(attempt.value || '').trim()) continue;
    const result = normalizeWhatsAppNumber(attempt.value);
    if (result.ok) return { ok: true, e164: result.e164, display: result.display, source: attempt.source };
    failures.push(`${attempt.source}: ${result.reason}`);
  }
  return {
    ok: false,
    reason: failures.length > 0 ? failures.join('; ') : 'no phone number on the candidate record',
  };
}

/** Meta answers with a code and a subcode; this turns them into something HR can act on. */
function explainMetaError(status, payload) {
  const error = payload?.error || {};
  const code = error.code;
  const subcode = error.error_subcode;
  const detail = error.error_user_msg || error.message || `HTTP ${status}`;

  if (code === 190) {
    return { code: 'TOKEN_INVALID', message: 'The WhatsApp access token is invalid or expired. Generate a new one and update WHATSAPP_ACCESS_TOKEN in Vercel.' };
  }
  if (code === 131026 || subcode === 131026) {
    return { code: 'NOT_ON_WHATSAPP', message: 'That number cannot receive WhatsApp messages (not on WhatsApp, or the number is wrong). Check the number on the candidate record.' };
  }
  if (code === 132000 || code === 132001 || subcode === 132000 || subcode === 132001) {
    return { code: 'TEMPLATE_MISMATCH', message: 'The template name, language or number of variables does not match what was approved in WhatsApp Manager.' };
  }
  if (code === 132007 || code === 132015) {
    return { code: 'TEMPLATE_PAUSED', message: 'Meta has paused or disabled that template for quality reasons. Check it in WhatsApp Manager.' };
  }
  if (code === 131047) {
    return { code: 'REENGAGEMENT', message: 'Meta requires a template for this message; the 24-hour customer service window is closed.' };
  }
  if (code === 130429 || code === 131056) {
    return { code: 'RATE_LIMITED', message: 'Meta rate-limited the send. It will go out on the next run.' };
  }
  if (code === 100) {
    return { code: 'BAD_REQUEST', message: `Meta rejected the request: ${detail}` };
  }
  return { code: code ? `META_${code}` : 'META_ERROR', message: detail };
}

async function sendViaMeta({ to, templateName, language, params }) {
  const config = whatsappConfig();
  if (!config.configured) {
    return {
      success: false,
      provider: 'meta',
      errorCode: 'NOT_CONFIGURED',
      errorMessage: `WhatsApp is not configured. Missing in Vercel: ${config.missing.join(', ') || 'WHATSAPP_PROVIDER'}.`,
    };
  }

  const url = `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`;
  const body = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'template',
    template: {
      name: templateName,
      language: { code: language },
      components: params.length > 0
        ? [{ type: 'body', parameters: params.map(text => ({ type: 'text', text: String(text) })) }]
        : [],
    },
  };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const payload = await res.json().catch(() => ({}));

    if (!res.ok) {
      const explained = explainMetaError(res.status, payload);
      console.error(`[whatsapp] Meta rejected the send to ${to}: ${explained.code} ${explained.message}`);
      return {
        success: false,
        provider: 'meta',
        errorCode: explained.code,
        errorMessage: explained.message,
        retriable: ['RATE_LIMITED'].includes(explained.code),
      };
    }

    const messageId = payload?.messages?.[0]?.id;
    console.log(`[whatsapp] Sent ${templateName} to ${to} via Meta. Message id: ${messageId || 'unknown'}`);
    return { success: true, provider: 'Meta WhatsApp Cloud API', messageId };
  } catch (err) {
    console.error('[whatsapp] Meta request failed:', err);
    return {
      success: false,
      provider: 'meta',
      errorCode: 'NETWORK',
      errorMessage: err?.message || 'Could not reach the WhatsApp provider',
      retriable: true,
    };
  }
}

const ADAPTERS = {
  meta: sendViaMeta,
  cloud: sendViaMeta,
  'cloud-api': sendViaMeta,
};

/**
 * Send one template message. This is the only door to a provider: the cron run and the
 * HR "send now" button both come through here, so a provider swap is one entry in
 * ADAPTERS and nothing else.
 */
export async function sendWhatsAppTemplate({ to, stageKey, params, templateName, language }) {
  const config = whatsappConfig();
  const adapter = ADAPTERS[config.provider];
  if (!adapter) {
    return {
      success: false,
      provider: config.provider || 'none',
      errorCode: 'NO_PROVIDER',
      errorMessage: 'No WhatsApp provider is configured. Set WHATSAPP_PROVIDER, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN in Vercel.',
    };
  }

  const name = templateName || templateNameFor(stageKey);
  if (!name) {
    return {
      success: false,
      provider: config.provider,
      errorCode: 'NO_TEMPLATE',
      errorMessage: `No WhatsApp template is mapped to the "${stageKey}" message.`,
    };
  }

  const number = typeof to === 'string' ? normalizeWhatsAppNumber(to) : to;
  if (!number?.ok) {
    return {
      success: false,
      provider: config.provider,
      errorCode: 'BAD_NUMBER',
      errorMessage: number?.reason || 'The recipient number is not usable.',
    };
  }

  return adapter({
    to: number.e164,
    templateName: name,
    language: language || config.language,
    params: Array.isArray(params) ? params : [],
  });
}
