/** Checks 7 to 9 of the gateway report: absences recorded after the date and the HR message, people with no shift, and reading a group's clock on your own. */
import { checkPastLeave } from '../src/modules/pastLeave.ts';
import { classifyIdle, idleLabel, sortIdle } from '../src/modules/dayPeople.ts';
import { afterAttempt, buildPayload, resolveAbsence } from '../src/modules/hrSyncCore.ts';
import { fitsBuckets, shiftWall } from '../../../src/services/zoneShift.ts';

type Say = (s?: string) => void;
type Table = (head: string[], rows: (string | number)[][]) => void;
type Verdict = (ok: boolean, label: string) => string;
const clock = (w: { day: string; minutes: number }) => `${String(Math.floor(w.minutes / 60)).padStart(2, '0')}:${String(w.minutes % 60).padStart(2, '0')} on ${w.day}`;

export function extraChecks(say: Say, table: Table, verdict: Verdict) {
  say('## 7. Absence recorded after the date, and the HR message it causes');
  say("**Standard (the rules we set):** up to six months (183 days) back; a reason is required for past days; past days are approved with the same action; a request that runs into the future is past only up to yesterday; the HR system gets one message with the person's HR id, the leave code, the days, and (for a change) the old code; nothing is sent when the person has no HR id or the activity has no code.");
  say('**Data:** today is 2026-11-26; Asha Rao has HR id HR-001; codes: sick = SL, vacation = AL; training has no code.');
  say();
  const today = '2026-11-26';
  const c1 = checkPastLeave({ today, start: '2026-11-20', end: '2026-11-21' });
  const c2 = checkPastLeave({ today, start: '2026-11-20', end: '2026-11-21', reason: 'Called in sick' });
  const c3 = checkPastLeave({ today, start: '2026-05-27', end: '2026-05-27', reason: 'Late entry' });
  const c4 = checkPastLeave({ today, start: '2026-05-26', end: '2026-05-27', reason: 'Late entry' });
  const c5 = checkPastLeave({ today, start: '2026-11-24', end: '2026-11-30', reason: 'Hospital stay' });
  table(['Case', 'Hand calculation', 'Expected', 'Actual', 'Result'], [
    ['Past days, no reason', 'a reason is required', 'refused', c1.error ? 'refused' : 'accepted', verdict(!!c1.error, 'past no reason')],
    ['Past days with a reason', '-', 'accepted, treated as past', c2.error ? 'refused' : c2.isPast ? 'accepted, past' : 'accepted', verdict(!c2.error && c2.isPast, 'past reason')],
    ['Exactly six months back', '2026-11-26 minus 183 days = 2026-05-27', 'accepted (earliest 2026-05-27)', c3.error ? 'refused' : `accepted (earliest ${c3.earliest})`, verdict(!c3.error && c3.earliest === '2026-05-27', 'six months')],
    ['One day further back', '2026-05-26 is before 2026-05-27', 'refused', c4.error ? 'refused' : 'accepted', verdict(!!c4.error, 'too far')],
    ['2026-11-24 to 2026-11-30', 'the past part is the 24th and 25th', '2026-11-24 to 2026-11-25', `${c5.pastFrom} to ${c5.pastTo}`, verdict(c5.pastFrom === '2026-11-24' && c5.pastTo === '2026-11-25', 'partial past')],
  ]);
  const abs = { id: 'a1', employeeId: 'e1', employeeName: 'Asha Rao', type: 'SICK', startDate: '2026-11-20', endDate: '2026-11-22', reason: 'private note' };
  const links = new Map([['e1', 'HR-001']]);
  const codes = new Map([['SICK', 'SL'], ['VACATION', 'AL']]);
  const created = buildPayload('CREATE', abs, resolveAbsence(abs, links, codes), 'Manager');
  const asVacation = { ...abs, type: 'VACATION' };
  const changed = buildPayload('CHANGE', asVacation, resolveAbsence(asVacation, links, codes, 'SICK'), 'Manager');
  const unlinked = resolveAbsence({ ...abs, employeeId: 'e9' }, links, codes).state;
  const unmapped = resolveAbsence({ ...abs, type: 'TRAINING' }, links, codes).state;
  const leaked = JSON.stringify(created).includes('private note');
  table(['HR message', 'Hand calculation', 'Expected', 'Actual', 'Result'], [
    ['Recorded: sick 20-22 Nov', 'HR id HR-001, code SL, 3 days (20, 21, 22)', 'absence.recorded, HR-001, SL, 3 days', `${created.event}, ${created.employeeId}, ${created.leaveCode}, ${created.days} days`, verdict(created.employeeId === 'HR-001' && created.leaveCode === 'SL' && created.days === 3, 'created')],
    ['Changed: sick to vacation', 'new code AL, old code SL', 'absence.changed, AL, previous SL', `${changed.event}, ${changed.leaveCode}, previous ${(changed as any).previousLeaveCode}`, verdict(changed.leaveCode === 'AL' && (changed as any).previousLeaveCode === 'SL', 'changed')],
    ['Our reason', 'stays with us', 'not in the message', leaked ? 'leaked' : 'not in the message', verdict(!leaked, 'reason')],
    ['Person with no HR id', 'held back', 'NOT_LINKED', unlinked, verdict(unlinked === 'NOT_LINKED', 'not linked')],
    ['Training (no code)', 'held back', 'NOT_MAPPED', unmapped, verdict(unmapped === 'NOT_MAPPED', 'not mapped')],
    ['Retry waits (seconds)', '30, 120, 600, 3600, 21600 then give up', '30, 600, FAILED', `${afterAttempt(1, false).waitSec}, ${afterAttempt(3, false).waitSec}, ${afterAttempt(6, false).state}`, verdict(afterAttempt(1, false).waitSec === 30 && afterAttempt(3, false).waitSec === 600 && afterAttempt(6, false).state === 'FAILED', 'retry')],
  ]);

  say('## 8. People with no shift on a day');
  say('**Standard (the rules we set):** approved time off covering the day = "Out of office (type)"; shifts on other days of the schedule but none today = "No shift assigned"; no shift anywhere in the schedule = "No schedule for day"; out of office listed first, then the rest, each alphabetical.');
  say();
  const rows = [
    { name: 'Zed', reason: classifyIdle({ onLeave: false, shiftsElsewhere: true }) },
    { name: 'Mia', reason: classifyIdle({ onLeave: true, shiftsElsewhere: true }) },
    { name: 'Abe', reason: classifyIdle({ onLeave: false, shiftsElsewhere: false }) },
    { name: 'Al', reason: classifyIdle({ onLeave: true, shiftsElsewhere: false }) },
  ];
  const order = sortIdle(rows).map((r) => r.name).join(', ');
  table(['Data', 'Expected', 'Actual', 'Result'], [
    ['Zed: other shifts, none today', 'NO_SHIFT, "No shift assigned"', `${rows[0].reason}, "${idleLabel(rows[0].reason, null)}"`, verdict(rows[0].reason === 'NO_SHIFT', 'zed')],
    ['Mia: on sick leave today', '"Out of office (Sick)"', `"${idleLabel(rows[1].reason, 'SICK')}"`, verdict(idleLabel(rows[1].reason, 'SICK') === 'Out of office (Sick)', 'mia')],
    ['Abe: no shifts in the schedule', 'NO_SCHEDULE, "No schedule for day"', `${rows[2].reason}, "${idleLabel(rows[2].reason, null)}"`, verdict(rows[2].reason === 'NO_SCHEDULE', 'abe')],
    ['Order of the four', 'Al, Mia (out of office), Abe, Zed', order, verdict(order === 'Al, Mia, Abe, Zed', 'idle order')],
  ]);

  say("## 9. Showing interval times on the viewer's own clock");
  say('**Standard:** a wall-clock time in one zone is the same instant as another wall-clock time elsewhere, daylight saving included; a bucket can only be relabelled when the zones are a whole number of bucket lengths apart.');
  say();
  const a = shiftWall('2026-11-23', 9 * 60, 'Asia/Kolkata', 'UTC');
  const b = shiftWall('2026-11-23', 22 * 60, 'America/New_York', 'Asia/Kolkata');
  const c = shiftWall('2026-07-15', 22 * 60, 'America/New_York', 'Asia/Kolkata');
  const hourly = fitsBuckets(['2026-11-23'], 'Asia/Kolkata', 'UTC', 60);
  const half = fitsBuckets(['2026-11-23'], 'Asia/Kolkata', 'UTC', 30);
  table(['Case', 'Hand calculation', 'Expected', 'Actual', 'Result'], [
    ['09:00 in Chennai to UTC', '09:00 minus 5:30', '03:30 on 2026-11-23', clock(a), verdict(a.minutes === 210 && a.day === '2026-11-23', 'ist utc')],
    ['22:00 New York (winter) to Chennai', 'EST is UTC-5: 03:00 UTC next day = 08:30 IST', '08:30 on 2026-11-24', clock(b), verdict(b.minutes === 510 && b.day === '2026-11-24', 'ny winter')],
    ['22:00 New York (summer) to Chennai', 'EDT is UTC-4: 02:00 UTC next day = 07:30 IST', '07:30 on 2026-07-16', clock(c), verdict(c.minutes === 450 && c.day === '2026-07-16', 'ny summer')],
    ['Hourly buckets, Chennai vs UTC (5:30 apart)', 'not a whole number of hours', 'cannot be relabelled', hourly ? 'can' : 'cannot', verdict(!hourly, 'fits 60')],
    ['Half-hour buckets, Chennai vs UTC', 'a whole number of half hours', 'can be relabelled', half ? 'can' : 'cannot', verdict(half, 'fits 30')],
  ]);
}
