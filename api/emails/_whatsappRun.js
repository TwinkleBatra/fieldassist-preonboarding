/**
 * The WhatsApp run.
 *
 * Same shape as the email run in ./_dueEmails.js, on purpose: it is called from the same
 * daily cron, it decides from the same rules in ./_schedule.js, and it writes its own log
 * on the candidate so a second run can never send the same stage twice. The two channels
 * keep separate logs, so an email going out never stops the WhatsApp message and the
 * other way round.
 *
 * It sends nothing at all unless both of these are true:
 *   1. HR switched WhatsApp on in Portal Settings (settings/whatsapp.enabled), and
 *   2. a provider is actually configured in Vercel.
 *
 * A send that fails is written to the candidate as Failed with the reason, and reported
 * in the run summary, so a broken template or an expired token shows up instead of
 * disappearing into a log nobody reads.
 */
import { getAdminDb } from '../auth/_firebaseAdmin.js';
import {
  istToday,
  dueStagesFor,
  reminderDatesFor,
  isFormComplete,
  isActiveCandidate,
  reminderStillUseful,
} from './_schedule.js';
import {
  buildTemplateParams,
  whatsappStatus,
  whatsappNumberFor,
  sendWhatsAppTemplate,
  templateNameFor,
} from './_whatsapp.js';

const CLAIM_TTL_MINUTES = 60;

function isClaimFresh(log) {
  if (!log || log.status !== 'Sending') return false;
  const claimedAt = log.claimedAt || log.sentAt;
  if (!claimedAt) return false;
  return Date.now() - new Date(claimedAt).getTime() < CLAIM_TTL_MINUTES * 60000;
}

/** Did any WhatsApp stage already go out today (IST)? */
function stageSentToday(stagesLog, today) {
  return Object.values(stagesLog || {}).some(log => {
    if (!log || log.status !== 'Sent' || !log.sentAt) return false;
    const when = new Date(log.sentAt);
    return Number.isFinite(when.getTime()) && istToday(when) === today;
  });
}

/** The switch HR controls. Absent document means off. */
export async function loadWhatsAppSettings(db) {
  try {
    const snap = await db.collection('settings').doc('whatsapp').get();
    const data = snap.exists ? snap.data() || {} : {};
    return {
      enabled: data.enabled === true,
      templateLanguage: typeof data.templateLanguage === 'string' ? data.templateLanguage : undefined,
      updatedBy: data.updatedBy,
      updatedAt: data.updatedAt,
    };
  } catch (err) {
    return { enabled: false, error: err?.message || 'Could not read the WhatsApp switch' };
  }
}

/**
 * Run the day's WhatsApp messages.
 *
 * dryRun reports what would go out without sending.
 * db and send are injectable so the rules can be exercised in a test without Firestore
 * or a real provider.
 */
export async function runDueWhatsApp({
  dryRun = false,
  today = istToday(),
  origin,
  db: injectedDb,
  send,
} = {}) {
  const summary = {
    ranAt: new Date().toISOString(),
    todayIst: today,
    dryRun,
    enabled: false,
    configured: false,
    candidatesChecked: 0,
    due: [],
    sent: [],
    failed: [],
    skipped: [],
  };

  const db = injectedDb || (await getAdminDb());
  if (!db) {
    summary.error = 'Firestore admin is not configured (FIREBASE_SERVICE_ACCOUNT_JSON missing).';
    return summary;
  }

  const settings = await loadWhatsAppSettings(db);
  const status = whatsappStatus();
  summary.enabled = settings.enabled;
  summary.configured = status.configured;
  summary.provider = status.provider;

  if (!settings.enabled) {
    summary.note = 'WhatsApp reminders are switched off in Portal Settings. Nothing was sent.';
    return summary;
  }
  if (!status.configured) {
    summary.missing = status.missing;
    summary.note = `WhatsApp is switched on but no provider is configured. Missing in Vercel: ${status.missing.join(', ')}. Nothing was sent.`;
    return summary;
  }

  const sendFn = send || sendWhatsAppTemplate;
  const snapshot = await db.collection('candidates').get();
  const base = origin || process.env.APP_URL || 'https://fieldassist-preonboarding-field-assist-hr.vercel.app';

  for (const doc of snapshot.docs) {
    const candidate = { id: doc.id, ...doc.data() };
    summary.candidatesChecked += 1;

    if (!isActiveCandidate(candidate)) {
      summary.skipped.push({ candidate: candidate.name || doc.id, reason: 'not active' });
      continue;
    }

    const number = whatsappNumberFor(candidate);
    if (!number.ok) {
      summary.skipped.push({ candidate: candidate.name || doc.id, reason: `no usable WhatsApp number (${number.reason})` });
      continue;
    }

    const stagesLog = candidate.whatsappAutomation?.stages || {};
    const nowIso = new Date().toISOString();
    const due = dueStagesFor(candidate, today, nowIso, stagesLog);

    for (const item of due) {
      const existing = stagesLog[item.stageKey];
      if (isClaimFresh(existing)) {
        summary.skipped.push({ candidate: candidate.name, stageKey: item.stageKey, reason: 'already being sent by another run' });
        continue;
      }

      const templateName = templateNameFor(item.stageKey);
      const params = buildTemplateParams(item.stageKey, candidate, base);
      const entry = {
        candidate: candidate.name || doc.id,
        candidateId: doc.id,
        phone: number.display,
        stageKey: item.stageKey,
        templateName,
        dueDate: item.dueDate,
        overdue: item.overdue,
        lateAdd: !!item.lateAdd,
      };

      if (dryRun) {
        summary.due.push(entry);
        continue;
      }

      const claimLog = {
        id: `whatsapp-${doc.id}-${item.stageKey}`,
        stageKey: item.stageKey,
        templateName,
        targetDate: item.dueDate,
        recipientPhone: number.display,
        recipientName: candidate.name || '',
        status: 'Sending',
        claimedAt: nowIso,
        triggeredBy: 'automated_cron',
        logs: [`Cron run ${today}: claimed for ${item.dueDate}${item.overdue ? ' (catch-up)' : ''}`],
      };

      try {
        await db.collection('candidates').doc(doc.id).set(
          { whatsappAutomation: { stages: { [item.stageKey]: claimLog }, lastEvaluatedAt: nowIso } },
          { merge: true }
        );

        const result = await sendFn({ to: number.e164, stageKey: item.stageKey, params, templateName });

        const finalLog = {
          ...claimLog,
          status: result.success ? 'Sent' : 'Failed',
          sentAt: nowIso,
          provider: result.provider || 'Unknown',
          messageId: result.messageId,
          errorCode: result.errorCode,
          errorMessage: result.success ? undefined : (result.errorMessage || 'Send failed'),
        };
        await db.collection('candidates').doc(doc.id).set(
          { whatsappAutomation: { stages: { [item.stageKey]: finalLog } } },
          { merge: true }
        );

        if (result.success) summary.sent.push(entry);
        else summary.failed.push({ ...entry, errorCode: result.errorCode, error: result.errorMessage });
      } catch (err) {
        const failedLog = {
          ...claimLog,
          status: 'Failed',
          sentAt: nowIso,
          errorMessage: err?.message || 'Send threw',
        };
        try {
          await db.collection('candidates').doc(doc.id).set(
            { whatsappAutomation: { stages: { [item.stageKey]: failedLog } } },
            { merge: true }
          );
        } catch {
          /* the run still reports the failure below */
        }
        summary.failed.push({ ...entry, error: err?.message || 'Send threw' });
      }
    }

    // The form reminder: only while the form is incomplete, at most once a day, never on
    // a morning that already carries a countdown message, and it stops by itself the
    // moment the form is complete.
    const reminderDates = reminderDatesFor(String(candidate.joiningDate || '').slice(0, 10));
    const reminderLog = stagesLog.form_reminder || {};
    const sentDates = Array.isArray(reminderLog.sentDates) ? reminderLog.sentDates : [];
    const pendingReminderDate = reminderDates.filter(date => date <= today && !sentDates.includes(date)).pop();
    // Never two messages on one morning: a day that already carries a countdown, the
    // details message, or a catch-up sent earlier today is left to that message.
    const otherMessageToday = due.length > 0 || stageSentToday(stagesLog, today);

    if (
      pendingReminderDate &&
      reminderStillUseful(candidate.joiningDate, today) &&
      !isFormComplete(candidate) &&
      !otherMessageToday
    ) {
      if (reminderLog.lastSentDate === today) {
        summary.skipped.push({ candidate: candidate.name, stageKey: 'form_reminder', reason: 'already reminded today' });
      } else if (isClaimFresh(reminderLog)) {
        summary.skipped.push({ candidate: candidate.name, stageKey: 'form_reminder', reason: 'already being sent by another run' });
      } else {
        const templateName = templateNameFor('form_reminder');
        const params = buildTemplateParams('form_reminder', candidate, base);
        const reminderEntry = {
          candidate: candidate.name || doc.id,
          candidateId: doc.id,
          phone: number.display,
          stageKey: 'form_reminder',
          templateName,
          dueDate: pendingReminderDate,
          overdue: pendingReminderDate < today,
        };

        if (dryRun) {
          summary.due.push(reminderEntry);
        } else {
          const nowIso = new Date().toISOString();
          const claimLog = {
            id: `whatsapp-${doc.id}-form_reminder`,
            stageKey: 'form_reminder',
            templateName,
            targetDate: pendingReminderDate,
            recipientPhone: number.display,
            recipientName: candidate.name || '',
            status: 'Sending',
            claimedAt: nowIso,
            lastSentDate: today,
            sentDates: [...sentDates, pendingReminderDate],
            triggeredBy: 'automated_cron',
            logs: [`Cron run ${today}: reminder for ${pendingReminderDate}`],
          };

          try {
            await db.collection('candidates').doc(doc.id).set(
              { whatsappAutomation: { stages: { form_reminder: claimLog } } },
              { merge: true }
            );
            const result = await sendFn({ to: number.e164, stageKey: 'form_reminder', params, templateName });
            const finalLog = {
              ...claimLog,
              status: result.success ? 'Sent' : 'Failed',
              sentAt: nowIso,
              provider: result.provider || 'Unknown',
              messageId: result.messageId,
              errorCode: result.errorCode,
              errorMessage: result.success ? undefined : (result.errorMessage || 'Send failed'),
            };
            await db.collection('candidates').doc(doc.id).set(
              { whatsappAutomation: { stages: { form_reminder: finalLog } } },
              { merge: true }
            );
            if (result.success) summary.sent.push(reminderEntry);
            else summary.failed.push({ ...reminderEntry, errorCode: result.errorCode, error: result.errorMessage });
          } catch (err) {
            summary.failed.push({ ...reminderEntry, error: err?.message || 'Send threw' });
          }
        }
      }
    }
  }

  return summary;
}
