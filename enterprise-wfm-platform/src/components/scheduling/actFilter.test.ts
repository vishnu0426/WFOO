/** backend/gateway/node_modules/.bin/tsx --test src/components/scheduling/actFilter.test.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { passesActivities } from './actFilter.ts';

const shift = (...t: string[]) => new Set(t);
describe('filter shifts by activity', () => {
  it('nothing chosen keeps everyone', () => { assert.equal(passesActivities(shift(), [], 'WITH_ANY'), true); });
  it('with any: at least one of them', () => {
    assert.equal(passesActivities(shift('MEAL'), ['MEAL', 'BREAK'], 'WITH_ANY'), true);
    assert.equal(passesActivities(shift(), ['MEAL', 'BREAK'], 'WITH_ANY'), false);
  });
  it('with all: every one of them', () => {
    assert.equal(passesActivities(shift('MEAL'), ['MEAL', 'BREAK'], 'WITH_ALL'), false);
    assert.equal(passesActivities(shift('MEAL', 'BREAK'), ['MEAL', 'BREAK'], 'WITH_ALL'), true);
  });
  it('without any: none of them', () => {
    assert.equal(passesActivities(shift('BREAK'), ['MEAL', 'BREAK'], 'WITHOUT_ANY'), false);
    assert.equal(passesActivities(shift(), ['MEAL', 'BREAK'], 'WITHOUT_ANY'), true);
  });
  it('without all: missing at least one', () => {
    assert.equal(passesActivities(shift('MEAL'), ['MEAL', 'BREAK'], 'WITHOUT_ALL'), true);
    assert.equal(passesActivities(shift('MEAL', 'BREAK'), ['MEAL', 'BREAK'], 'WITHOUT_ALL'), false);
  });
});
