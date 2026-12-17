import { FirstDayScheduleItem } from '../types';

/** "11:00 AM" -> minutes from midnight. Falls back to 11:00 AM for anything unparseable. */
function toMinutes(time?: string): number {
  const match = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec((time || '').trim());
  if (!match) return 11 * 60;
  const hour = Number(match[1]) % 12;
  const minutes = Number(match[2]);
  return hour * 60 + minutes + (/pm/i.test(match[3]) ? 12 * 60 : 0);
}

function toClock(totalMinutes: number): string {
  const mins = ((totalMinutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const hour24 = Math.floor(mins / 60);
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const padded = String(mins % 60).padStart(2, '0');
  return `${hour12}:${padded} ${hour24 < 12 ? 'AM' : 'PM'}`;
}

/**
 * The first day, in the order it actually happens, with every time counted from the
 * reporting time on the candidate's card so the two can never disagree.
 */
export function buildOfficeFirstDay(reportingTime?: string): FirstDayScheduleItem[] {
  const start = toMinutes(reportingTime);
  const at = (offset: number) => toClock(start + offset);

  return [
    {
      time: at(0),
      title: 'Arrive and report',
      description: 'Come to the office at your reporting time and tell reception you are joining today. Ask for HR if you are unsure where to go.',
      location: 'Reception'
    },
    {
      time: at(15),
      title: 'Guest pass and security',
      description: 'Reception will give you a guest pass and take you through the security check-in. Keep the pass with you for the day.',
      location: 'Front desk'
    },
    {
      time: at(30),
      title: 'HR welcome and induction',
      description: 'A short sit-down with HR: how the day will run, the policies you should know, and who to ask for what.',
      location: 'Conference room'
    },
    {
      time: at(90),
      title: 'Laptop and accounts',
      description: 'Collect your laptop and get your email and other accounts set up with IT.',
      location: 'IT desk'
    },
    {
      time: at(135),
      title: 'Lunch with the team',
      description: 'Lunch with your team and the other new joiners. Nothing to prepare.',
      location: 'Cafeteria'
    },
    {
      time: at(195),
      title: 'Meet your team',
      description: 'Your manager introduces you to the team and walks you through what your first week looks like.',
      location: 'Team area'
    },
    {
      time: at(300),
      title: 'End-of-day check-in',
      description: 'A short check-in with HR before you leave: what went well, what you still need, and what tomorrow looks like.',
      location: 'HR desk'
    }
  ];
}
