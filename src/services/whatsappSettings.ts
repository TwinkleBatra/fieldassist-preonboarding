import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

/**
 * The WhatsApp switch.
 *
 * Only the switch lives here, never a credential: the provider token stays in Vercel and
 * is only ever read by the server. HR turns WhatsApp on here once a provider exists; the
 * cron then sends, and until both this switch and the Vercel credentials are present
 * nothing goes out.
 *
 * The document is settings/whatsapp, which the existing Firestore rules already cover:
 * readable by anyone signed in, writable by HR only.
 */
export interface WhatsAppSettings {
  enabled: boolean;
  templateLanguage?: string;
  updatedAt?: string;
  updatedBy?: string;
}

const STORAGE_KEY = 'fieldassist_whatsapp_settings_v1';
const DOC_PATH = { collection: 'settings', id: 'whatsapp' } as const;

const EMPTY: WhatsAppSettings = { enabled: false };

let cached: WhatsAppSettings = { ...EMPTY };
let hydrated = false;

try {
  const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  if (raw) {
    const parsed = JSON.parse(raw);
    cached = {
      enabled: parsed.enabled === true,
      templateLanguage: parsed.templateLanguage,
      updatedAt: parsed.updatedAt,
      updatedBy: parsed.updatedBy,
    };
  }
} catch {
  cached = { ...EMPTY };
}

function writeCache(next: WhatsAppSettings) {
  cached = next;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: the in-memory copy still serves this session */
  }
}

export function getWhatsAppSettings(): WhatsAppSettings {
  return { ...cached };
}

export function whatsappHydrated(): boolean {
  return hydrated;
}

export async function hydrateWhatsAppSettings(): Promise<WhatsAppSettings> {
  try {
    const snap = await getDoc(doc(db, DOC_PATH.collection, DOC_PATH.id));
    if (snap.exists()) {
      const data = snap.data() as Partial<WhatsAppSettings>;
      writeCache({
        enabled: data.enabled === true,
        templateLanguage: data.templateLanguage,
        updatedAt: data.updatedAt,
        updatedBy: data.updatedBy,
      });
    }
  } catch (err) {
    console.warn('Could not load the WhatsApp switch from Firestore:', err);
  }
  hydrated = true;
  return getWhatsAppSettings();
}

export async function saveWhatsAppSettings(
  patch: Partial<WhatsAppSettings>,
  updatedBy?: string
): Promise<{ ok: boolean; errorMessage?: string }> {
  const next: WhatsAppSettings = {
    enabled: patch.enabled !== undefined ? patch.enabled : cached.enabled,
    templateLanguage: patch.templateLanguage ?? cached.templateLanguage,
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy || cached.updatedBy || '',
  };
  writeCache(next);
  try {
    await setDoc(doc(db, DOC_PATH.collection, DOC_PATH.id), next as unknown as Record<string, unknown>, { merge: true });
    return { ok: true };
  } catch (err: any) {
    return { ok: false, errorMessage: err?.message || 'Could not save to Firestore' };
  }
}

/** What the server says about the provider, so the portal can explain what is missing. */
export interface WhatsAppProviderStatus {
  provider: string;
  configured: boolean;
  missing: string[];
  language: string;
  templates: Record<string, string>;
}

export async function fetchWhatsAppProviderStatus(): Promise<WhatsAppProviderStatus | null> {
  try {
    const res = await fetch('/api/emails/status');
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    const data = await res.json();
    const config = data?.whatsappConfig;
    if (!config) return null;
    return {
      provider: String(config.provider || 'none'),
      configured: config.configured === true,
      missing: Array.isArray(config.missing) ? config.missing.map(String) : [],
      language: String(config.language || 'en'),
      templates: config.templates || {},
    };
  } catch {
    return null;
  }
}

// Load once so any screen that shows the switch has the shared value.
hydrateWhatsAppSettings().catch(() => {});
