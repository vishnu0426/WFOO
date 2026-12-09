import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeExtras, extrasAfterEdit, readExtras, takesAway, withExtras } from '../src/modules/platform/licenceMath.ts';

const pro = { isCustom: false, seatsMax: 100, maxUsers: 20, maxSites: 3, maxWorkspaces: 2, modules: ['FORECASTING', 'SCHEDULING'] };
const ent = { isCustom: false, seatsMax: 500, maxUsers: 100, maxSites: 10, maxWorkspaces: 5, modules: ['FORECASTING', 'SCHEDULING', 'REPORTING'] };

test('recorded extras sit on top of the new plan; a module the plan includes is not listed as kept', () => {
  const { plan, kept } = withExtras(ent, readExtras({ maxEmployees: 25, modules: ['REPORTING'] }));
  assert.equal(plan.seatsMax, 525);
  assert.equal(plan.maxUsers, 100);
  assert.deepEqual(plan.modules, ent.modules);
  assert.equal(describeExtras(kept), '+25 employee seats');
});

test('a downgrade keeps the extra seats and module, and takes something away', () => {
  const { plan, kept } = withExtras(pro, readExtras({ maxEmployees: 25, modules: ['REPORTING'] }));
  assert.equal(plan.seatsMax, 125);
  assert.equal(describeExtras(kept), '+25 employee seats, Reporting');
  assert.equal(takesAway({ maxEmployees: 525, maxUsers: 100, maxSites: 10, maxWorkspaces: 5, modules: ent.modules }, plan), true);
});

test('an upgrade takes nothing away; losing only a module does', () => {
  const now = { maxEmployees: 100, maxUsers: 20, maxSites: 3, maxWorkspaces: 2, modules: ['FORECASTING', 'SCHEDULING'] };
  assert.equal(takesAway(now, ent), false);
  assert.equal(takesAway(now, { ...ent, modules: ['FORECASTING'] }), true);
});

test('typing a limit by hand sets that extra and leaves the others as recorded', () => {
  const e = extrasAfterEdit(readExtras({ maxUsers: 5 }), { maxEmployees: 130 }, pro);
  assert.equal(describeExtras(e), '+30 employee seats, +5 user accounts');
  assert.equal(describeExtras(extrasAfterEdit(e, { maxEmployees: 90 }, pro)), '+5 user accounts');
});

test('nothing on a negotiated plan is an extra', () => {
  assert.equal(describeExtras(extrasAfterEdit(readExtras({ maxUsers: 5 }), { maxEmployees: 900 }, { ...pro, isCustom: true })), '');
});
