import React, { useEffect, useMemo, useState } from 'react';
import { X, Settings, MapPin, Clock, Mail, Plus, Trash2, RotateCcw, Save, CheckCircle2, AlertCircle, MessageCircle } from 'lucide-react';
import { JoiningLocation } from '../../types';
import {
  EmailCopyOverride,
  FirstDayStepOverride,
  PortalSettings,
  getPortalSettings,
  hydratePortalSettings,
  savePortalSettings,
} from '../../services/portalSettings';
import {
  WhatsAppProviderStatus,
  fetchWhatsAppProviderStatus,
  hydrateWhatsAppSettings,
  saveWhatsAppSettings,
} from '../../services/whatsappSettings';

interface PortalSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  locations: JoiningLocation[];
  hrEmail?: string;
  onSaved?: () => void;
}

type Tab = 'locations' | 'firstDay' | 'emails' | 'whatsapp';

const EMAIL_STAGES: { key: string; label: string }[] = [
  { key: 'account_ready', label: 'Portal invite' },
  { key: 'welcome_7d', label: '7 days to go' },
  { key: 'culture_5d', label: '5 days to go' },
  { key: 'comm_3d', label: '3 days to go' },
  { key: 'day1_1d', label: 'Day before joining' },
];

/** The default day, as editable offsets from the reporting time. */
const DEFAULT_TEMPLATE: FirstDayStepOverride[] = [
  { offsetMinutes: 0, title: 'Arrive and report', description: 'Come to the office at your reporting time and tell reception you are joining today. Ask for HR if you are unsure where to go.', location: 'Reception' },
  { offsetMinutes: 30, title: 'HR welcome and induction', description: 'A short sit-down with HR: how the day will run, the policies you should know, and who to ask for what.', location: 'Conference room' },
  { offsetMinutes: 75, title: 'Laptop and accounts', description: 'Collect your laptop and get your email and other accounts set up with IT.', location: 'IT desk' },
  { offsetMinutes: 120, title: 'Lunch with new joiners', description: 'Lunch with the other new joiners. Nothing to prepare.', location: 'Cafeteria' },
  { offsetMinutes: 180, title: 'Meet your team', description: 'Your manager introduces you to the team and walks you through what your first week looks like.', location: 'Team area' },
  { offsetMinutes: 300, title: 'End-of-day check-in', description: 'A short check-in with HR before you leave: what went well, what you still need, and what tomorrow looks like.', location: 'HR desk' },
];

const DEFAULT_SUBJECTS: Record<string, string> = {
  account_ready: 'Your FieldAssist onboarding portal is ready',
  welcome_7d: '7 days to go, {{Name}}',
  culture_5d: '5 days to go, {{Name}}',
  comm_3d: '3 days to go, {{Name}}',
  day1_1d: 'See you tomorrow, {{Name}}',
};

const fieldClass = 'w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-600/30';

export const PortalSettingsModal: React.FC<PortalSettingsModalProps> = ({ isOpen, onClose, locations, hrEmail, onSaved }) => {
  const [tab, setTab] = useState<Tab>('locations');
  const [settings, setSettings] = useState<PortalSettings>(getPortalSettings());
  const [selectedLocationId, setSelectedLocationId] = useState<string>(locations[0]?.id || '');
  const [template, setTemplate] = useState<FirstDayStepOverride[]>(DEFAULT_TEMPLATE);
  const [subjects, setSubjects] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [waEnabled, setWaEnabled] = useState(false);
  const [waProvider, setWaProvider] = useState<WhatsAppProviderStatus | null>(null);
  const [waSaving, setWaSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    hydrateWhatsAppSettings().then(fresh => {
      if (alive) setWaEnabled(fresh.enabled);
    });
    fetchWhatsAppProviderStatus().then(status => {
      if (alive) setWaProvider(status);
    });
    return () => { alive = false; };
  }, [isOpen]);

  const saveWhatsAppSwitch = async (nextEnabled: boolean) => {
    setWaSaving(true);
    setStatus(null);
    const res = await saveWhatsAppSettings({ enabled: nextEnabled }, hrEmail);
    setWaSaving(false);
    if (res.ok) {
      setWaEnabled(nextEnabled);
      setStatus({
        type: 'ok',
        text: nextEnabled
          ? 'WhatsApp reminders are on. They will send from the next daily run, but only once a provider is configured.'
          : 'WhatsApp reminders are off. Nothing will be sent on WhatsApp.',
      });
      onSaved?.();
    } else {
      setStatus({ type: 'error', text: res.errorMessage || 'Could not save the WhatsApp switch' });
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    hydratePortalSettings().then(fresh => {
      if (!alive) return;
      setSettings(fresh);
      setTemplate(fresh.firstDayTemplate && fresh.firstDayTemplate.length > 0 ? fresh.firstDayTemplate : DEFAULT_TEMPLATE);
      const nextSubjects: Record<string, string> = {};
      EMAIL_STAGES.forEach(stage => {
        nextSubjects[stage.key] = fresh.emails?.[stage.key]?.subject || '';
      });
      setSubjects(nextSubjects);
    });
    return () => { alive = false; };
  }, [isOpen]);

  const selectedLocation = useMemo(
    () => locations.find(l => l.id === selectedLocationId) || locations[0],
    [locations, selectedLocationId]
  );

  const [locationDraft, setLocationDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!selectedLocation) return;
    setLocationDraft({
      officeAddress: selectedLocation.officeAddress || '',
      firstDayInstructions: selectedLocation.firstDayInstructions || '',
      reportingTime: selectedLocation.reportingTime || '',
      dressCode: selectedLocation.dressCode || '',
      lunchInfo: selectedLocation.lunchInfo || '',
    });
  }, [selectedLocation?.id, settings]);

  if (!isOpen) return null;

  const save = async (patch: Partial<PortalSettings>, message: string) => {
    setSaving(true);
    const res = await savePortalSettings(patch, hrEmail);
    setSaving(false);
    if (res.ok) {
      setSettings(getPortalSettings());
      setStatus({ type: 'ok', text: message });
      onSaved?.();
      setTimeout(() => setStatus(null), 4000);
    } else {
      setStatus({ type: 'error', text: res.errorMessage || 'Could not save' });
    }
  };

  const saveLocation = () => {
    if (!selectedLocation) return;
    const cleaned: Record<string, string> = {};
    Object.entries(locationDraft).forEach(([key, value]) => {
      if ((value || '').trim() !== '') cleaned[key] = value;
    });
    const nextLocations = { ...settings.locations };
    if (Object.keys(cleaned).length === 0) delete nextLocations[selectedLocation.id];
    else nextLocations[selectedLocation.id] = cleaned;
    save({ locations: nextLocations }, `${selectedLocation.name} saved. Candidates see it on their next load.`);
  };

  const resetLocation = () => {
    if (!selectedLocation) return;
    const nextLocations = { ...settings.locations };
    delete nextLocations[selectedLocation.id];
    save({ locations: nextLocations }, `${selectedLocation.name} is back to the default from the app.`);
  };

  const updateStep = (index: number, patch: Partial<FirstDayStepOverride>) => {
    setTemplate(prev => prev.map((step, i) => (i === index ? { ...step, ...patch } : step)));
  };

  const saveTemplate = () => {
    const cleaned = template
      .map(step => ({
        offsetMinutes: Number.isFinite(Number(step.offsetMinutes)) ? Number(step.offsetMinutes) : 0,
        title: (step.title || '').trim(),
        description: (step.description || '').trim(),
        location: (step.location || '').trim(),
      }))
      .filter(step => step.title !== '');
    if (cleaned.length === 0) {
      setStatus({ type: 'error', text: 'A first day needs at least one step with a title.' });
      return;
    }
    save({ firstDayTemplate: cleaned }, 'First-day timeline saved. Every candidate follows it from their own reporting time.');
  };

  const saveSubjects = () => {
    const emails: Record<string, EmailCopyOverride> = { ...settings.emails };
    EMAIL_STAGES.forEach(stage => {
      const value = (subjects[stage.key] || '').trim();
      if (value === '') delete emails[stage.key];
      else emails[stage.key] = { ...(emails[stage.key] || {}), subject: value };
    });
    save({ emails }, 'Email subjects saved. They are used the next time an email is sent.');
  };

  // Preview the draft itself, not the saved template, so an edit shows before saving.
  const preview = useMemo(() => {
    const raw = (selectedLocation?.reportingTime || '11:00 AM').trim();
    const match = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(raw);
    const start = match ? (Number(match[1]) % 12) * 60 + Number(match[2]) + (/pm/i.test(match[3]) ? 720 : 0) : 660;
    const clock = (total: number) => {
      const mins = ((total % 1440) + 1440) % 1440;
      const h24 = Math.floor(mins / 60);
      const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
      return `${h12}:${String(mins % 60).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`;
    };
    return template
      .slice()
      .sort((a, b) => a.offsetMinutes - b.offsetMinutes)
      .map(step => ({ time: clock(start + Number(step.offsetMinutes || 0)), title: step.title, location: step.location }));
  }, [selectedLocation?.reportingTime, template]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-4xl w-full my-8 overflow-hidden flex flex-col max-h-[88vh]">
        <div className="bg-gradient-to-r from-purple-900 via-indigo-900 to-purple-950 p-6 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-purple-500/20 rounded-xl border border-purple-400/30">
              <Settings className="w-6 h-6 text-purple-300" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">Portal Settings</h3>
              <p className="text-xs text-purple-200 mt-0.5">What a candidate reads on the portal and in their emails. Saved for the whole team, not just this browser.</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-white/10 text-purple-200 hover:text-white transition cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 pt-4 bg-slate-50 border-b border-slate-200 flex items-center gap-2 shrink-0">
          {([
            { id: 'locations' as Tab, label: 'Office addresses', icon: MapPin },
            { id: 'firstDay' as Tab, label: 'First-day timeline', icon: Clock },
            { id: 'emails' as Tab, label: 'Email subjects', icon: Mail },
            { id: 'whatsapp' as Tab, label: 'WhatsApp', icon: MessageCircle },
          ]).map(item => (
            <button
              key={item.id}
              onClick={() => { setTab(item.id); setStatus(null); }}
              className={`flex items-center gap-2 px-3.5 py-2.5 text-xs font-bold rounded-t-lg border-b-2 transition cursor-pointer ${tab === item.id ? 'border-purple-700 text-purple-800 bg-white' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
            >
              <item.icon className="w-4 h-4" />
              {item.label}
            </button>
          ))}
        </div>

        {status && (
          <div className={`mx-6 mt-4 p-3 rounded-xl border text-xs font-medium flex items-start gap-2 ${status.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
            {status.type === 'ok' ? <CheckCircle2 className="w-4 h-4 mt-0.5" /> : <AlertCircle className="w-4 h-4 mt-0.5" />}
            <span>{status.text}</span>
          </div>
        )}

        <div className="p-6 overflow-y-auto">
          {tab === 'locations' && (
            <div className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-700">Location</label>
                <select
                  value={selectedLocation?.id || ''}
                  onChange={e => setSelectedLocationId(e.target.value)}
                  className={`${fieldClass} mt-1`}
                >
                  {locations.map(loc => (
                    <option key={loc.id} value={loc.id}>{loc.name} ({loc.city})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">Office address shown to the candidate</label>
                <textarea rows={4} value={locationDraft.officeAddress || ''} onChange={e => setLocationDraft({ ...locationDraft, officeAddress: e.target.value })} className={`${fieldClass} mt-1 font-mono`} />
                <p className="text-[11px] text-slate-500 mt-1">Leave it empty to use the address that ships with the app. International locations show no address at all.</p>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">Access and security instructions</label>
                <textarea rows={3} value={locationDraft.firstDayInstructions || ''} onChange={e => setLocationDraft({ ...locationDraft, firstDayInstructions: e.target.value })} className={`${fieldClass} mt-1`} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700">Reporting time</label>
                  <input value={locationDraft.reportingTime || ''} onChange={e => setLocationDraft({ ...locationDraft, reportingTime: e.target.value })} placeholder="11:00 AM" className={`${fieldClass} mt-1`} />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Dress code</label>
                  <input value={locationDraft.dressCode || ''} onChange={e => setLocationDraft({ ...locationDraft, dressCode: e.target.value })} placeholder="Smart Casuals" className={`${fieldClass} mt-1`} />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Lunch note</label>
                  <input value={locationDraft.lunchInfo || ''} onChange={e => setLocationDraft({ ...locationDraft, lunchInfo: e.target.value })} placeholder="In-house cafeteria" className={`${fieldClass} mt-1`} />
                </div>
              </div>
              <div className="flex items-center gap-2 pt-2">
                <button onClick={saveLocation} disabled={saving} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold transition cursor-pointer disabled:opacity-60">
                  <Save className="w-4 h-4" /> Save this location
                </button>
                <button onClick={resetLocation} disabled={saving} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer disabled:opacity-60">
                  <RotateCcw className="w-4 h-4" /> Back to default
                </button>
              </div>
            </div>
          )}

          {tab === 'firstDay' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600">
                Times are minutes after the candidate&apos;s reporting time, so the day still moves with their own start time.
                {selectedLocation ? ` Preview below uses ${selectedLocation.name} at ${selectedLocation.reportingTime || '11:00 AM'}.` : ''}
              </p>
              <div className="space-y-3">
                {template.map((step, index) => (
                  <div key={index} className="border border-slate-200 rounded-xl p-3 bg-slate-50/60 space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={step.offsetMinutes}
                        onChange={e => updateStep(index, { offsetMinutes: Number(e.target.value) })}
                        className="w-20 text-xs px-2 py-1.5 bg-white border border-slate-300 rounded-lg"
                        title="Minutes after reporting time"
                      />
                      <span className="text-[11px] text-slate-500">min after reporting</span>
                      <input value={step.title} onChange={e => updateStep(index, { title: e.target.value })} placeholder="Step title" className="flex-1 text-xs px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-bold" />
                      <input value={step.location} onChange={e => updateStep(index, { location: e.target.value })} placeholder="Place" className="w-32 text-xs px-2 py-1.5 bg-white border border-slate-300 rounded-lg" />
                      <button onClick={() => setTemplate(prev => prev.filter((_, i) => i !== index))} className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer" title="Remove step">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <textarea rows={2} value={step.description} onChange={e => updateStep(index, { description: e.target.value })} placeholder="One calm line on what happens" className="w-full text-xs px-2 py-1.5 bg-white border border-slate-300 rounded-lg" />
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={() => setTemplate(prev => [...prev, { offsetMinutes: (prev[prev.length - 1]?.offsetMinutes || 0) + 30, title: '', description: '', location: '' }])} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer">
                  <Plus className="w-4 h-4" /> Add a step
                </button>
                <button onClick={() => setTemplate(DEFAULT_TEMPLATE)} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer">
                  <RotateCcw className="w-4 h-4" /> Reset the draft to the default six steps
                </button>
                <button onClick={saveTemplate} disabled={saving} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold transition cursor-pointer disabled:opacity-60">
                  <Save className="w-4 h-4" /> Save the timeline
                </button>
              </div>
              <div className="border border-slate-200 rounded-xl p-3">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-2">Preview</p>
                <ul className="space-y-1">
                  {preview.map(step => (
                    <li key={step.title + step.time} className="text-xs text-slate-700">
                      <span className="font-bold text-purple-800">{step.time}</span> &nbsp;{step.title}
                      {step.location ? <span className="text-slate-400"> &middot; {step.location}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {tab === 'emails' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600">
                Subject lines for the five candidate emails. Use <span className="font-mono bg-slate-100 px-1 rounded">{'{{Name}}'}</span> where the candidate&apos;s first name should go.
                The body copy of each email is still written in code; it moves into this screen once the new design is approved.
              </p>
              {EMAIL_STAGES.map(stage => (
                <div key={stage.key}>
                  <label className="text-xs font-bold text-slate-700">{stage.label}</label>
                  <input
                    value={subjects[stage.key] ?? ''}
                    onChange={e => setSubjects({ ...subjects, [stage.key]: e.target.value })}
                    placeholder={DEFAULT_SUBJECTS[stage.key]}
                    className={`${fieldClass} mt-1`}
                  />
                  <p className="text-[11px] text-slate-400 mt-1">Default: {DEFAULT_SUBJECTS[stage.key]}</p>
                </div>
              ))}
              <div className="pt-2">
                <button onClick={saveSubjects} disabled={saving} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold transition cursor-pointer disabled:opacity-60">
                  <Save className="w-4 h-4" /> Save subjects
                </button>
              </div>
            </div>
          )}

          {tab === 'whatsapp' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                The same reminders as the emails, sent on WhatsApp as well: 10, 7 and 5 days before joining, a nudge while the
                form is open, and the details message on the last working day. Messages only go out through approved WhatsApp
                templates, from a business number on the WhatsApp Business Platform.
              </p>

              <div className="rounded-xl border border-slate-200 p-4 flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-bold text-slate-800">Send WhatsApp reminders</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Off by default. Turning this on does nothing until the provider settings are in Vercel.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => saveWhatsAppSwitch(!waEnabled)}
                  disabled={waSaving}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${waEnabled ? 'bg-emerald-600' : 'bg-slate-300'} disabled:opacity-60`}
                  aria-pressed={waEnabled}
                  aria-label="Send WhatsApp reminders"
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${waEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                <p className="text-xs font-bold text-slate-800">Provider</p>
                {!waProvider && <p className="text-[11px] text-slate-500">Could not read the provider status from the server.</p>}
                {waProvider && (
                  <>
                    <p className="text-[11px] text-slate-600">
                      {waProvider.configured ? (
                        <span className="font-semibold text-emerald-700">Connected ({waProvider.provider})</span>
                      ) : (
                        <span className="font-semibold text-amber-700">Not connected</span>
                      )}
                      {!waProvider.configured && waProvider.missing.length > 0 && (
                        <>. Missing in Vercel: <span className="font-mono">{waProvider.missing.join(', ')}</span></>
                      )}
                    </p>
                    <div className="pt-1">
                      <p className="text-[11px] font-semibold text-slate-700">Templates in use</p>
                      <ul className="mt-1 space-y-0.5">
                        {Object.entries(waProvider.templates).map(([stageKey, templateName]) => (
                          <li key={stageKey} className="text-[11px] text-slate-500">
                            <span className="font-mono text-slate-700">{templateName}</span> · {stageKey}
                          </li>
                        ))}
                      </ul>
                      <p className="text-[11px] text-slate-400 mt-2">
                        Language: <span className="font-mono">{waProvider.language}</span>. A template that is not approved yet is rejected
                        at send time, and the reason appears on the candidate.
                      </p>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
