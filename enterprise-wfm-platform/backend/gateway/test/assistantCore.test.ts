import test from 'node:test';
import assert from 'node:assert/strict';
import { BY_DATE, onlyATime, parseWhen, readFollowUp, readQuestion, shortByDay, slotTime } from '../src/modules/assistantCore.ts';

const TODAY = '2026-11-26';      // a Thursday

test('when: dates, days and relative words', () => {
  assert.deepEqual(parseWhen('who is off on 2026-12-24?', TODAY), { from: '2026-12-24', to: '2026-12-24', label: '2026-12-24' });
  assert.equal(parseWhen('who is off tomorrow', TODAY)!.from, '2026-11-27');
  assert.equal(parseWhen('who was off yesterday', TODAY)!.from, '2026-11-25');
  const nw = parseWhen('how many do we need next week', TODAY)!;
  assert.deepEqual([nw.from, nw.to], ['2026-11-30', '2026-12-06']);                     // Monday to Sunday after this week
  const tw = parseWhen('this week', TODAY)!;
  assert.deepEqual([tw.from, tw.to], ['2026-11-23', '2026-11-29']);
  assert.deepEqual([parseWhen('this week', TODAY, 6)!.from, parseWhen('this week', TODAY, 6)!.to], ['2026-11-22', '2026-11-28']);   // a week that starts on Sunday
  const nm = parseWhen('next month', TODAY)!;
  assert.deepEqual([nm.from, nm.to], ['2026-12-01', '2026-12-31']);
  assert.deepEqual([parseWhen('in december', TODAY)!.from, parseWhen('in december', TODAY)!.to], ['2026-12-01', '2026-12-31']);
  assert.equal(parseWhen('in march', TODAY)!.from, '2027-03-01');                         // a month already gone means next year
  assert.deepEqual([parseWhen('the next 14 days', TODAY)!.from, parseWhen('the next 14 days', TODAY)!.to], ['2026-11-26', '2026-12-09']);
  assert.equal(parseWhen('who is off on monday', TODAY)!.from, '2026-11-30');
  assert.equal(parseWhen('who is off on thursday', TODAY)!.from, '2026-12-03');             // today is Thursday: the next one
  assert.equal(parseWhen('how accurate is the forecast', TODAY), null);
});

test('what is being asked', () => {
  const q = (s: string) => readQuestion(s, TODAY).intent;
  assert.equal(q('Who is off tomorrow?'), 'WHO_OFF');
  assert.equal(q("who's on leave next week"), 'WHO_OFF');
  assert.equal(q('Which days are we short in the next 14 days?'), 'SHORT_DAYS');
  assert.equal(q('Are we understaffed on Monday?'), 'SHORT_DAYS');
  assert.equal(q('How many people do we need next month?'), 'NEED');
  assert.equal(q('what headcount do we need in december'), 'NEED');
  assert.equal(q('How accurate is the forecast?'), 'ACCURACY');
  assert.equal(q('Who is not fully allocated?'), 'ALLOCATION');
  assert.equal(q('How many people can be off in the week of 2026-12-21?'), 'LEAVE_ROOM');
  assert.equal(q('What is our attrition?'), 'ATTRITION');
  assert.equal(q('How much sickness do we have?'), 'ABSENCE');
  assert.equal(q('How is required staff calculated?'), 'EXPLAIN');
  assert.equal(q('Why do we need 40 agents on Monday?'), 'EXPLAIN');
  assert.equal(q('tell me a joke'), 'HELP');
  assert.equal(q(''), 'HELP');
});

test('the first thing asked wins when two are in one question', () => {
  assert.equal(readQuestion('Who is off next week, and are we short?', TODAY).intent, 'WHO_OFF');
});

test('short days: per day need, shortfall and the worst quarter hour', () => {
  const required = new Array(192).fill(0), staffed = new Array(192).fill(0);
  for (let s = 32; s < 64; s++) { required[s] = 10; staffed[s] = 10; }                     // day 1: fully covered 08:00-16:00
  for (let s = 32; s < 64; s++) { required[96 + s] = 10; staffed[96 + s] = s >= 40 && s < 44 ? 6 : 10; }   // day 2: four slots 4 short (10:00-11:00)
  const r = shortByDay(['d1', 'd2'], required, staffed);
  assert.deepEqual([r[0].shortSlots, r[0].coveragePct, r[0].worstSlot], [0, 100, null]);
  assert.deepEqual([r[1].needSlots, r[1].shortSlots, r[1].worstShort, r[1].worstSlot, r[1].coveragePct], [320, 16, 4, 40, 95]);
  assert.equal(slotTime(40), '10:00'); assert.equal(slotTime(95), '23:45');
});

test('follow-ups: a message that is only a time keeps the topic and takes the new time', () => {
  const asked = readQuestion('Who is off tomorrow?', TODAY);
  const prev = { intent: asked.intent, when: asked.when };
  for (const text of ['and next week?', 'What about Friday?', 'next month', 'and in the next 14 days', 'how about 2026-12-24?']) {
    const r = readFollowUp(text, TODAY, 0, prev);
    assert.equal(r.intent, 'WHO_OFF', text);
    assert.equal(r.followUp, true, text);
    assert.ok(r.when, text);
  }
  assert.equal(readFollowUp('and next week?', TODAY, 0, prev).when!.label, 'next week');
});

test('follow-ups: "and how many do we need?" keeps the earlier time', () => {
  const r = readFollowUp('and how many people do we need?', TODAY, 0, { intent: 'WHO_OFF', when: parseWhen('next week', TODAY) });
  assert.equal(r.intent, 'NEED');
  assert.equal(r.when!.label, 'next week');
  assert.equal(r.followUp, true);
});

test('follow-ups: an unrelated sentence with a time in it is not taken for one, and a new full question stands alone', () => {
  const prev = { intent: 'WHO_OFF' as const, when: parseWhen('tomorrow', TODAY) };
  assert.equal(readFollowUp('what is the weather tomorrow', TODAY, 0, prev).intent, 'HELP');
  assert.equal(readFollowUp('book a meeting next week', TODAY, 0, prev).intent, 'HELP');
  const full = readFollowUp('How accurate is the forecast?', TODAY, 0, prev);
  assert.deepEqual([full.intent, full.when, full.followUp], ['ACCURACY', null, false]);
  assert.equal(readFollowUp('and next week?', TODAY, 0, null).intent, 'HELP', 'nothing to follow');
  assert.equal(readFollowUp('and next week?', TODAY, 0, { intent: 'HELP', when: null }).intent, 'HELP');
  assert.equal(onlyATime('and next week?'), true);
  assert.equal(onlyATime('and the weather next week?'), false);
});

test('follow-ups: only some answers change with the dates', () => {
  assert.deepEqual([...BY_DATE].sort(), ['LEAVE_ROOM', 'NEED', 'SHORT_DAYS', 'WHO_OFF']);
});
