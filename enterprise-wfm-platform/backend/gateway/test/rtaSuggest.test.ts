/** RTA mapping suggestions: what is proposed for a state and reason with no mapping, and what is never guessed. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { norm, suggestMapping, type SugActivity, type SugMapRow } from '../src/modules/rtaSuggest.ts';

const act = (id: string, name: string, category: string, countsAsWork = false, status = 'ACTIVE'): SugActivity => ({ id, name, category, countsAsWork, status });
const ACTS = [act('w', 'Login', 'WORK', true), act('c', 'On_call', 'WORK', true), act('m', 'Meal', 'MEAL'), act('b', 'Paid break', 'BREAK'), act('t', 'Team meeting', 'MEETING'), act('x', 'Old', 'MEAL', false, 'INACTIVE')];
const MAP: SugMapRow[] = [
  { state: 'NOT_READY', reason: 'Lunch', activityId: 'm' }, { state: 'EVT_AGENT_LOGOUT', reason: 'Looged_out', activityId: null }, { state: 'READY', reason: 'IDLE', activityId: 'w' },
];

describe('norm', () => {
  it('reads one state written different ways as the same', () => {
    assert.equal(norm('EVT_AGENT_NOT_READY'), 'not ready');
    assert.equal(norm('Not-Ready'), 'not ready');
    assert.equal(norm(' NOT READY '), 'not ready');
  });
});

describe('suggestMapping', () => {
  it('maps a state written another way to the same activity as the mapped one', () => {
    const s = suggestMapping('EVT_AGENT_NOT_READY', 'Lunch', ACTS, MAP);
    assert.equal(s.kind, 'ACTIVITY'); assert.equal(s.activityId, 'm'); assert.match(s.why, /same state written differently/);
  });
  it('a bare numeric reason code is never guessed', () => {
    const s = suggestMapping('NOT_READY', '4', ACTS, MAP);
    assert.equal(s.kind, 'NONE'); assert.match(s.why, /only a number/);
  });
  it('reads lunch, tea and meeting from the words', () => {
    assert.equal(suggestMapping('NOT_READY', 'Lunch Break', ACTS, []).activityId, 'm');
    assert.equal(suggestMapping('NOT_READY', 'Tea Break', ACTS, []).activityId, 'b');
    assert.equal(suggestMapping('NOT_READY', 'Team Meeting', ACTS, []).activityId, 't');
  });
  it('a logout is Not working', () => {
    const s = suggestMapping('EVT_AGENT_LOGOUT', '', ACTS, []);
    assert.equal(s.kind, 'NOT_WORKING'); assert.equal(s.activityId, null);
  });
  it('never proposes an inactive activity', () => {
    const only = [act('x', 'Old Meal', 'MEAL', false, 'INACTIVE')];
    assert.equal(suggestMapping('NOT_READY', 'Lunch', only, []).kind, 'NONE');
  });
  it('not-ready with no reason says what is missing instead of guessing', () => {
    const s = suggestMapping('NOT_READY', '', ACTS, []);
    assert.equal(s.kind, 'NONE'); assert.match(s.why, /send a reason/);
  });
  it('unknown words get no proposal', () => {
    assert.equal(suggestMapping('FOO', 'BAR', ACTS, []).kind, 'NONE');
  });
});
