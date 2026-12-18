/**
 * The countdown email run.
 *
 * Called once a day by the Vercel cron on /api/emails/status. For every active
 * candidate it works out which stage is due from the joining date, sends what is due
 * through the same sendEmail helper the manual buttons use, and writes the stage log
 * back to Firestore so a second run can never send the same stage twice.
 *
 * Rules, all in IST (Asia/Kolkata):
 *   - 10 days before joining, 7 days before, 5 days before.
 *   - The details email (day1_1d) goes on the last working day before joining, so a
 *     Monday joining gets it on Friday.
 *   - The countdown emails stay exactly on their day, weekend or not. Only the details
 *     email moves off a weekend, to the last working day before joining.
 *   - A stage missed because the server was down is caught up once on the next run.
 *   - A candidate added after the 5-day date has passed gets no countdown at all; only
 *     the details email, 30 minutes after creation, on any day including a weekend.
 *   - A form reminder goes at 8, 6 and 3 days before joining, never on a day that
 *     already carries another email, only while the form is incomplete, never twice in
 *     a day, and it stops by itself the moment the form is complete.
 *   - Nothing is sent after the joining date, and the details email is not sent on the
 *     joining day itself (it says "see you tomorrow").
 */
import { getAdminDb } from '../auth/_firebaseAdmin.js';
import { getFullEmailContent } from './_templates.js';
import { sendEmail } from './_emailHelper.js';

const IST_OFFSET_MINUTES = 330;
const STAGE_ORDER = ['welcome_7d', 'culture_5d', 'comm_3d', 'day1_1d'];
// Stage identifiers kept from the original five-stage naming; the offsets are 10/7/5.
const DAYS_BEFORE = { welcome_7d: 10, culture_5d: 7, comm_3d: 5 };
const CLAIM_TTL_MINUTES = 60;

/** Today's date in IST as YYYY-MM-DD. */
export function istToday(now = new Date()) {
  const shifted = new Date(now.getTime() + IST_OFFSET_MINUTES * 60000);
  return shifted.toISOString().slice(0, 10);
}

function toDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toIso(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(iso, days) {
  const date = toDate(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekday(iso) {
  return toDate(iso).getUTCDay();
}

export function isWeekend(iso) {
  const day = weekday(iso);
  return day === 0 || day === 6;
}

/** Walk back to the nearest weekday, so a weekend date becomes the Friday before it. */
export function previousWorkingDay(iso) {
  let date = iso;
  let guard = 0;
  while (isWeekend(date) && guard < 10) {
    date = addDays(date, -1);
    guard += 1;
  }
  return date;
}

/** The last working day strictly before the joining date. */
export function lastWorkingDayBefore(joiningDate) {
  return previousWorkingDay(addDays(joiningDate, -1));
}

/**
 * The date a stage is meant to go out.
 * The countdown emails stay exactly on their day, weekend or not; only the details
 * email moves to the last working day before joining.
 */
export function dueDateFor(stageKey, joiningDate) {
  if (!joiningDate) return null;
  if (stageKey === 'day1_1d') return lastWorkingDayBefore(joiningDate);
  const offset = DAYS_BEFORE[stageKey];
  if (!offset) return null;
  return addDays(joiningDate, -offset);
}

/**
 * The days the form reminder may fire: 8, 6 and 3 days before joining. They sit between
 * the countdown emails so a candidate never gets two emails on the same morning.
 */
export function reminderDatesFor(joiningDate) {
  if (!joiningDate) return [];
  const dates = [addDays(joiningDate, -8), addDays(joiningDate, -6), addDays(joiningDate, -3)];
  return Array.from(new Set(dates)).sort();
}

/** A form counts as done when the candidate submitted or the form is at 100%. */
export function isFormComplete(candidate) {
  const status = String(candidate.formStatus || '').toLowerCase();
  const fd = candidate.formData || {};
  if (status === 'submitted' || status === 'verified') return true;
  if (fd.isSubmitted === true) return true;
  const pct = Number(fd.completionPercentage);
  if (Number.isFinite(pct) && pct >= 100) return true;
  return false;
}

/** A candidate added after a stage's date has passed never gets that stage. */
export function wasAddedAfter(candidate, dueDate) {
  const created = String(candidate.createdAt || '').slice(0, 10);
  if (!created) return false;
  return created > dueDate;
}

/** A late add waits this long before the details email goes, so HR can still fix it. */
export const LATE_ADD_DELAY_MINUTES = 30;

/**
 * Which stages should go out now, in order, for one candidate.
 * now is an ISO timestamp so the late-add delay can be measured in minutes.
 */
export function dueStagesFor(candidate, today = istToday(), now = new Date().toISOString()) {
  const joiningDate = String(candidate.joiningDate || '').slice(0, 10);
  if (!joiningDate) return [];
  if (joiningDate < today) return [];

  const due = [];
  const threeDayDate = dueDateFor('comm_3d', joiningDate);
  const lateAdd = wasAddedAfter(candidate, threeDayDate);

  for (const stageKey of STAGE_ORDER) {
    const dueDate = dueDateFor(stageKey, joiningDate);
    if (!dueDate) continue;
    if (stageKey === 'day1_1d' && joiningDate === today) continue;

    const log = candidate.emailAutomation?.stages?.[stageKey];
    if (log?.status === 'Sent') continue;

    // A late add (created after the last countdown date) gets only the details email,
    // and it goes a short while after creation rather than waiting for its calendar
    // date, so a candidate added on a Saturday still hears from us that day.
    if (stageKey === 'day1_1d' && lateAdd) {
      const createdAt = new Date(candidate.createdAt || '').getTime();
      if (!Number.isFinite(createdAt)) continue;
      if (new Date(now).getTime() < createdAt + LATE_ADD_DELAY_MINUTES * 60000) continue;
      due.push({ stageKey, dueDate, overdue: true, lateAdd: true });
      continue;
    }

    if (dueDate > today) continue;

    // A countdown whose date had already passed when the candidate was added never runs.
    if (stageKey !== 'day1_1d' && wasAddedAfter(candidate, dueDate)) continue;

    due.push({ stageKey, dueDate, overdue: dueDate < today });
  }
  return due;
}

function isActive(candidate) {
  const status = String(candidate.status || '').toLowerCase();
  return !(status.includes('cancel') || status.includes('inactive') || status.includes('reject'));
}

function isClaimFresh(log) {
  if (!log || log.status !== 'Sending') return false;
  const claimedAt = log.claimedAt || log.sentAt;
  if (!claimedAt) return false;
  return Date.now() - new Date(claimedAt).getTime() < CLAIM_TTL_MINUTES * 60000;
}

async function loadSubjectOverrides(db) {
  try {
    const snap = await db.collection('settings').doc('portalSettings').get();
    const emails = snap.exists ? snap.data()?.emails || {} : {};
    const out = {};
    Object.keys(emails).forEach(key => {
      const subject = emails[key]?.subject;
      if (typeof subject === 'string' && subject.trim() !== '') out[key] = subject;
    });
    return out;
  } catch {
    return {};
  }
}

function firstNameOf(name) {
  const first = String(name || '').trim().split(/\s+/)[0] || 'there';
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/** Run the day's countdown emails. dryRun reports what would go out without sending. */
export async function runDueEmails({ dryRun = false, today = istToday(), origin } = {}) {
  const summary = {
    ranAt: new Date().toISOString(),
    todayIst: today,
    dryRun,
    candidatesChecked: 0,
    due: [],
    sent: [],
    failed: [],
    skipped: [],
  };

  const db = await getAdminDb();
  if (!db) {
    summary.error = 'Firestore admin is not configured (FIREBASE_SERVICE_ACCOUNT_JSON missing).';
    return summary;
  }

  const subjectOverrides = await loadSubjectOverrides(db);
  const snapshot = await db.collection('candidates').get();
  const base = origin || process.env.APP_URL || 'https://fieldassist-preonboarding-field-assist-hr.vercel.app';

  for (const doc of snapshot.docs) {
    const candidate = { id: doc.id, ...doc.data() };
    summary.candidatesChecked += 1;

    if (!isActive(candidate)) {
      summary.skipped.push({ candidate: candidate.name || doc.id, reason: 'not active' });
      continue;
    }
    if (!candidate.email) {
      summary.skipped.push({ candidate: candidate.name || doc.id, reason: 'no email address' });
      continue;
    }

    const nowIso = new Date().toISOString();
    const due = dueStagesFor(candidate, today, nowIso);
    if (due.length === 0) continue;

    for (const item of due) {
      const existing = candidate.emailAutomation?.stages?.[item.stageKey];
      if (isClaimFresh(existing)) {
        summary.skipped.push({ candidate: candidate.name, stageKey: item.stageKey, reason: 'already being sent by another run' });
        continue;
      }

      const entry = {
        candidate: candidate.name || doc.id,
        candidateId: doc.id,
        email: candidate.email,
        stageKey: item.stageKey,
        dueDate: item.dueDate,
        overdue: item.overdue,
        lateAdd: !!item.lateAdd,
      };

      if (dryRun) {
        summary.due.push(entry);
        continue;
      }

      const content = getFullEmailContent(item.stageKey, candidate, base);
      const override = subjectOverrides[item.stageKey];
      const subject = override
        ? override.replace(/{{Name}}|{{firstName}}/g, firstNameOf(candidate.name))
        : content.subject;
      const nowIso = new Date().toISOString();

      const claimLog = {
        id: `email-${doc.id}-${item.stageKey}`,
        stageKey: item.stageKey,
        stageName: subject,
        targetDate: item.dueDate,
        recipientEmail: candidate.email,
        recipientName: candidate.name || '',
        subject,
        status: 'Sending',
        claimedAt: nowIso,
        triggeredBy: 'automated_cron',
        logs: [`Cron run ${today}: claimed for ${item.dueDate}${item.overdue ? ' (catch-up)' : ''}`],
      };

      try {
        await db.collection('candidates').doc(doc.id).set(
          { emailAutomation: { stages: { [item.stageKey]: claimLog }, lastEvaluatedAt: nowIso } },
          { merge: true }
        );

        const result = await sendEmail({
          toEmail: candidate.email,
          toName: candidate.name,
          subject,
          bodyText: content.bodyText,
          bodyHtml: content.bodyHtml,
        });

        const finalLog = {
          ...claimLog,
          status: result.success ? 'Sent' : 'Failed',
          sentAt: nowIso,
          provider: result.provider || 'Unknown',
          errorMessage: result.success ? undefined : (result.errorMessage || 'Send failed'),
        };
        await db.collection('candidates').doc(doc.id).set(
          { emailAutomation: { stages: { [item.stageKey]: finalLog } } },
          { merge: true }
        );

        if (result.success) summary.sent.push({ ...entry, subject });
        else summary.failed.push({ ...entry, error: result.errorMessage });
      } catch (err) {
        const failedLog = { ...claimLog, status: 'Failed', sentAt: nowIso, errorMessage: err?.message || 'Send threw' };
        try {
          await db.collection('candidates').doc(doc.id).set(
            { emailAutomation: { stages: { [item.stageKey]: failedLog } } },
            { merge: true }
          );
        } catch {
          /* the run still reports the failure below */
        }
        summary.failed.push({ ...entry, error: err?.message || 'Send threw' });
      }
    }

    // The form reminder: only while the form is incomplete, at most once a day, and it
    // stops by itself the moment the form is complete.
    const reminderDates = reminderDatesFor(String(candidate.joiningDate || '').slice(0, 10));
    const reminderLog = candidate.emailAutomation?.stages?.form_reminder || {};
    const sentDates = Array.isArray(reminderLog.sentDates) ? reminderLog.sentDates : [];
    const pendingReminderDate = reminderDates.filter(date => date <= today && !sentDates.includes(date)).pop();

    // Never two emails on one morning: a day that already carries a countdown or the
    // details email is left to that email.
    const otherEmailToday = due.length > 0;

    if (pendingReminderDate && !isFormComplete(candidate) && !otherEmailToday) {
      if (reminderLog.lastSentDate === today) {
        summary.skipped.push({ candidate: candidate.name, stageKey: 'form_reminder', reason: 'already reminded today' });
      } else if (isClaimFresh(reminderLog)) {
        summary.skipped.push({ candidate: candidate.name, stageKey: 'form_reminder', reason: 'already being sent by another run' });
      } else {
        const reminderEntry = {
          candidate: candidate.name || doc.id,
          candidateId: doc.id,
          email: candidate.email,
          stageKey: 'form_reminder',
          dueDate: pendingReminderDate,
          overdue: pendingReminderDate < today,
        };

        if (dryRun) {
          summary.due.push(reminderEntry);
        } else {
          const reminder = buildFormReminder(candidate, base);
          const nowIso = new Date().toISOString();
          const claimLog = {
            id: `email-${doc.id}-form_reminder`,
            stageKey: 'form_reminder',
            stageName: reminder.subject,
            targetDate: pendingReminderDate,
            recipientEmail: candidate.email,
            recipientName: candidate.name || '',
            subject: reminder.subject,
            status: 'Sending',
            claimedAt: nowIso,
            lastSentDate: today,
            sentDates: [...sentDates, pendingReminderDate],
            triggeredBy: 'automated_cron',
            logs: [`Cron run ${today}: reminder for ${pendingReminderDate}`],
          };

          try {
            await db.collection('candidates').doc(doc.id).set(
              { emailAutomation: { stages: { form_reminder: claimLog } } },
              { merge: true }
            );
            const result = await sendEmail({
              toEmail: candidate.email,
              toName: candidate.name,
              subject: reminder.subject,
              bodyText: reminder.bodyText,
              bodyHtml: reminder.bodyHtml,
            });
            const finalLog = {
              ...claimLog,
              status: result.success ? 'Sent' : 'Failed',
              sentAt: nowIso,
              provider: result.provider || 'Unknown',
              errorMessage: result.success ? undefined : (result.errorMessage || 'Send failed'),
            };
            await db.collection('candidates').doc(doc.id).set(
              { emailAutomation: { stages: { form_reminder: finalLog } } },
              { merge: true }
            );
            if (result.success) summary.sent.push({ ...reminderEntry, subject: reminder.subject });
            else summary.failed.push({ ...reminderEntry, error: result.errorMessage });
          } catch (err) {
            summary.failed.push({ ...reminderEntry, error: err?.message || 'Send threw' });
          }
        }
      }
    }
  }

  return summary;
}

/**
 * The nudge for an unfinished pre-onboarding form, on the same shell as the portal
 * invite so it reads as part of the same run of emails.
 */
export function buildFormReminder(candidate, base) {
  const firstName = firstNameOf(candidate.name);
  const code = String(candidate.accessCode || candidate.id || '').trim();
  const portalUrl = code ? `${base}/?code=${encodeURIComponent(code)}` : base;
  const joiningDate = String(candidate.joiningDate || '').slice(0, 10);
  const formatted = joiningDate
    ? new Date(`${joiningDate}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : 'your joining date';
  const subject = `One last thing before ${formatted}, ${firstName}`;
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  const bodyText = `Hi ${firstName},

Your pre-onboarding form is still open. It takes about 10 minutes, and it is what lets us keep your first day light.

Finish it here: ${portalUrl}
Access code: ${code}

If something in the form is unclear or a document is not ready, reply to this email and I will help.

Twinkle Verma
Pre-onboarding
People & Culture
+91 84475 40934

If you have any question, write to me at Twinkle.Verma@Fieldassist.com

---
FieldAssist (Flick2Know Technologies Pvt. Ltd.)
Corporate HQ: Plot No. 12, Sector 44, Gurugram, Haryana 122003, India
Official HR Onboarding Communication | twinkle.verma@fieldassist.com`;

  const bodyHtml = `
<div style="margin:0;padding:0;background-color:#f3f6fd;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3f6fd;">
    <tr>
      <td align="center" style="padding:32px 14px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;background-color:#ffffff;border:1px solid #e0e7f8;border-radius:16px;overflow:hidden;">
          <tr><td style="height:4px;background-color:#3d4ee8;font-size:0;line-height:0;">&nbsp;</td></tr>
          <tr>
            <td style="padding:30px 28px 0 28px;font-family:${font};">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
                <td style="padding-right:8px;vertical-align:middle;"><div style="width:10px;height:10px;background-color:#3d4ee8;border-radius:3px;font-size:0;line-height:0;">&nbsp;</div></td>
                <td style="vertical-align:middle;"><span style="font-size:15px;font-weight:700;color:#1c2a7a;letter-spacing:-0.01em;">FieldAssist</span></td>
              </tr></table>
              <div style="height:1px;background-color:#dce4f6;margin:20px 0 26px 0;font-size:0;line-height:0;">&nbsp;</div>
              <p style="margin:0 0 12px 0;font-size:21px;line-height:1.35;font-weight:600;color:#1c2a7a;">Hi ${firstName}, your form is still open.</p>
              <p style="margin:0 0 14px 0;font-size:15px;line-height:1.65;color:#3d4453;">You join us on ${formatted}, and your pre-onboarding form is not finished yet. It takes about 10 minutes, and it is what lets us keep your first day light.</p>
            </td>
          </tr>
          <tr>
            <td style="padding:8px 28px 0 28px;font-family:${font};">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#eef2fe;border:1px solid #dbe3f5;border-radius:12px;">
                <tr>
                  <td style="padding:18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
                      <td align="center" bgcolor="#3d4ee8" style="border-radius:10px;"><a href="${portalUrl}" target="_blank" rel="noopener noreferrer" style="display:block;padding:15px 22px;font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;font-family:${font};">Finish my form</a></td>
                    </tr></table>
                    <p style="margin:14px 0 0 0;font-size:13px;line-height:1.5;color:#5f6b85;text-align:center;">Or use this code to sign in: <span style="font-family:'SFMono-Regular',Consolas,Menlo,monospace;font-size:14px;font-weight:600;color:#1c2a7a;letter-spacing:0.06em;">${code}</span></p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 28px 0 28px;font-family:${font};">
              <p style="margin:0;font-size:15px;line-height:1.65;color:#3d4453;">If something in the form is unclear or a document is not ready, reply to this email and I will help.</p>
            </td>
          </tr>
          <tr><td style="padding:26px 28px 0 28px;"><div style="height:1px;background-color:#dce4f6;font-size:0;line-height:0;">&nbsp;</div></td></tr>
          <tr>
            <td style="padding:22px 28px 30px 28px;font-family:${font};">
              <p style="margin:0;font-size:14px;line-height:1.6;font-weight:600;color:#1c2a7a;">Twinkle Verma</p>
              <p style="margin:2px 0 0 0;font-size:13px;line-height:1.55;color:#3f4a6b;">Pre-onboarding</p>
              <p style="margin:0;font-size:13px;line-height:1.55;color:#3f4a6b;">People &amp; Culture</p>
              <p style="margin:0;font-size:13px;line-height:1.55;color:#3f4a6b;">+91 84475 40934</p>
              <p style="margin:14px 0 0 0;font-size:14px;line-height:1.6;color:#3d4453;">If you have any question, write to me at <a href="mailto:Twinkle.Verma@Fieldassist.com" style="color:#3d4ee8;text-decoration:none;font-weight:600;">Twinkle.Verma@Fieldassist.com</a>.</p>
            </td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;">
          <tr><td style="padding:16px 12px 0 12px;font-family:${font};font-size:11px;line-height:1.5;color:#7b86a3;text-align:center;">FieldAssist (Flick2Know Technologies Pvt. Ltd.), Plot No. 12, Sector 44, Gurugram, Haryana 122003, India</td></tr>
        </table>
      </td>
    </tr>
  </table>
</div>`;

  return { subject, bodyText, bodyHtml };
}
