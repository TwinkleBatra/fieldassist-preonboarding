/**
 * The scheduling rules, with no dependencies.
 *
 * Everything here is pure date and candidate arithmetic, so the email run and the
 * WhatsApp run decide from exactly the same rules and the same code. Keeping it in
 * its own file also means the rules can be tested with plain node, without Firestore
 * or a mail transport.
 *
 * Rules, all in IST (Asia/Kolkata):
 *   - 10 days before joining, 7 days before, 5 days before.
 *   - The details message (day1_1d) goes on the last working day before joining, so a
 *     Monday joining gets it on Friday.
 *   - The countdown messages stay exactly on their day, weekend or not. Only the details
 *     message moves off a weekend, to the last working day before joining.
 *   - A stage missed because the server was down is caught up once on the next run.
 *   - A candidate added after the 5-day date has passed gets no countdown at all; only
 *     the details message, 30 minutes after creation, on any day including a weekend.
 *   - A form reminder goes at 8, 6 and 3 days before joining, never on a day that
 *     already carries another message, only while the form is incomplete, never twice in
 *     a day, and it stops by itself the moment the form is complete.
 *   - Nothing is sent after the joining date, and the details message is not sent on the
 *     joining day itself (it says "see you tomorrow").
 */

const IST_OFFSET_MINUTES = 330;

export const STAGE_ORDER = ['welcome_7d', 'culture_5d', 'comm_3d', 'day1_1d'];

// Stage identifiers kept from the original five-stage naming; the offsets are 10/7/5.
export const DAYS_BEFORE = { welcome_7d: 10, culture_5d: 7, comm_3d: 5 };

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
 * The countdown messages stay exactly on their day, weekend or not; only the details
 * message moves to the last working day before joining.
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
 * the countdown messages so a candidate never gets two messages on the same morning.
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

/** A late add waits this long before the details message goes, so HR can still fix it. */
export const LATE_ADD_DELAY_MINUTES = 30;

/**
 * Which stages should go out now, in order, for one candidate.
 * now is an ISO timestamp so the late-add delay can be measured in minutes.
 * sentLogs is the log of the channel being decided for: the email run passes the email
 * stages, the WhatsApp run passes the WhatsApp stages, so one channel being sent never
 * suppresses the other.
 */
export function dueStagesFor(
  candidate,
  today = istToday(),
  now = new Date().toISOString(),
  sentLogs = candidate.emailAutomation?.stages
) {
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

    const log = sentLogs?.[stageKey];
    if (log?.status === 'Sent') continue;

    // A late add (created after the last countdown date) gets only the details message,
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

/**
 * A form reminder only makes sense before the joining day: on the joining morning the
 * candidate is already here, and a "your form is still open" nudge then reads as careless.
 */
export function reminderStillUseful(joiningDate, today) {
  const joining = String(joiningDate || '').slice(0, 10);
  if (!joining) return false;
  return today < joining;
}

/** A candidate who cancelled or was rejected gets nothing on either channel. */
export function isActiveCandidate(candidate) {
  const status = String(candidate.status || '').toLowerCase();
  return !(status.includes('cancel') || status.includes('inactive') || status.includes('reject'));
}

export function firstNameOf(name) {
  const first = String(name || '').trim().split(/\s+/)[0] || 'there';
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/** The joining date as "14 January 2027", the way the emails and messages write it. */
export function formatJoiningDate(joiningDate) {
  const iso = String(joiningDate || '').slice(0, 10);
  if (!iso) return '';
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
