/** The words under the timetable form.  backend/gateway/node_modules/.bin/tsx --test src/components/reports/scheduleText.test.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { notReady, summary, type Planned } from './scheduleText.ts';

const base: Planned = { name: 'Roster', rangeLabel: 'Next 7 days', frequency: 'WEEKLY', dayOfWeek: 0, dayOfMonth: 1, hour: 7, zone: 'Kolkata time', format: 'XLSX', emails: 0, roles: [], webhook: false };

describe('timetable summary', () => {
  it('says what will happen', () => {
    assert.equal(summary(base), 'Roster for next 7 days, every Monday at 07:00 (Kolkata time), as Excel.');
    assert.equal(summary({ ...base, frequency: 'DAILY', emails: 2, roles: ['Managers'] }), 'Roster for next 7 days, every day at 07:00 (Kolkata time), as Excel, to 2 email addresses and everyone in Managers.');
    assert.match(summary({ ...base, frequency: 'MONTHLY', dayOfMonth: 3, emails: 1, webhook: true }), /on day 3 of each month .* to 1 email address and a Teams or Slack notice\./);
  });
  it('says why it cannot be scheduled yet', () => {
    assert.equal(notReady(base), 'Add at least one recipient to schedule it.');
    assert.match(notReady({ ...base, name: 'R', emails: 1 }), /name/);
    for (const p of [{ emails: 1 }, { roles: ['Managers'] }, { webhook: true }]) assert.equal(notReady({ ...base, ...p }), '');
  });
});
