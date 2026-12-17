import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

/**
 * HR-editable portal settings.
 *
 * Everything here overrides a value that used to be hardcoded: the office address and
 * first-day instructions on a location record, the default first-day timeline, and the
 * subject line of each candidate email. The code keeps the current values as defaults,
 * so an empty override always falls back to what shipped.
 */
export interface FirstDayStepOverride {
  offsetMinutes: number;
  title: string;
  description: string;
  location: string;
}

export interface LocationOverride {
  officeAddress?: string;
  firstDayInstructions?: string;
  reportingTime?: string;
  dressCode?: string;
  lunchInfo?: string;
  googleMapsUrl?: string;
}

export interface EmailCopyOverride {
  subject?: string;
}

export interface PortalSettings {
  locations: Record<string, LocationOverride>;
  firstDayTemplate: FirstDayStepOverride[] | null;
  emails: Record<string, EmailCopyOverride>;
  updatedAt?: string;
  updatedBy?: string;
}

const STORAGE_KEY = 'fieldassist_portal_settings_v1';
const DOC_PATH = { collection: 'settings', id: 'portalSettings' } as const;

const EMPTY: PortalSettings = { locations: {}, firstDayTemplate: null, emails: {} };

let cached: PortalSettings = { ...EMPTY };
let hydrated = false;

try {
  const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  if (raw) {
    const parsed = JSON.parse(raw);
    cached = {
      locations: parsed.locations || {},
      firstDayTemplate: Array.isArray(parsed.firstDayTemplate) ? parsed.firstDayTemplate : null,
      emails: parsed.emails || {},
      updatedAt: parsed.updatedAt,
      updatedBy: parsed.updatedBy,
    };
  }
} catch {
  cached = { ...EMPTY };
}

function writeCache(next: PortalSettings) {
  cached = next;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: the in-memory copy still serves this session */
  }
}

export function getPortalSettings(): PortalSettings {
  return {
    locations: { ...cached.locations },
    firstDayTemplate: cached.firstDayTemplate ? cached.firstDayTemplate.map(step => ({ ...step })) : null,
    emails: { ...cached.emails },
    updatedAt: cached.updatedAt,
    updatedBy: cached.updatedBy,
  };
}

export async function hydratePortalSettings(): Promise<PortalSettings> {
  try {
    const snap = await getDoc(doc(db, DOC_PATH.collection, DOC_PATH.id));
    if (snap.exists()) {
      const data = snap.data() as Partial<PortalSettings>;
      writeCache({
        locations: data.locations || {},
        firstDayTemplate: Array.isArray(data.firstDayTemplate) && data.firstDayTemplate.length > 0 ? data.firstDayTemplate : null,
        emails: data.emails || {},
        updatedAt: data.updatedAt,
        updatedBy: data.updatedBy,
      });
    }
  } catch (err) {
    console.warn('Could not load portal settings from Firestore:', err);
  }
  hydrated = true;
  return getPortalSettings();
}

export function portalSettingsHydrated(): boolean {
  return hydrated;
}

export async function savePortalSettings(
  patch: Partial<PortalSettings>,
  updatedBy?: string
): Promise<{ ok: boolean; errorMessage?: string }> {
  const next: PortalSettings = {
    locations: patch.locations ?? cached.locations,
    firstDayTemplate: patch.firstDayTemplate !== undefined ? patch.firstDayTemplate : cached.firstDayTemplate,
    emails: patch.emails ?? cached.emails,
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

/** The HR-edited first-day template, or null to use the code default. */
export function getFirstDayTemplate(): FirstDayStepOverride[] | null {
  return cached.firstDayTemplate && cached.firstDayTemplate.length > 0
    ? cached.firstDayTemplate.map(step => ({ ...step }))
    : null;
}

/** Apply the HR-edited values for one location over its code record. */
export function applyLocationOverride<T extends { id: string }>(location: T): T {
  const override = cached.locations?.[location.id];
  if (!override) return location;
  const merged: Record<string, unknown> = { ...location };
  (Object.keys(override) as (keyof LocationOverride)[]).forEach(key => {
    const value = override[key];
    if (typeof value === 'string' && value.trim() !== '') merged[key as string] = value;
  });
  return merged as T;
}

/** The HR-edited subject for an email stage, or undefined to use the code default. */
export function getEmailSubjectOverride(stageKey: string): string | undefined {
  const subject = cached.emails?.[stageKey]?.subject;
  return subject && subject.trim() !== '' ? subject : undefined;
}

// Load the shared settings once, so any screen that renders locations or the first day
// picks them up without each component having to ask.
hydratePortalSettings().catch(() => {});
