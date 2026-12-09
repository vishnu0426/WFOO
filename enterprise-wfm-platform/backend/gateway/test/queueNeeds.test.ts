import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distinctNeeds, needKey, needName, normaliseNeeds, parseSkillCell, qualifies } from '../src/modules/queueNeeds.ts';

const name = (id: string) => ({ sw: 'Swahili', bl: 'Billing', t2: 'Tier 2' } as Record<string, string>)[id] ?? id;

test('needs are checked: no skill twice, a level from 1 to 5, at most five, and put in one order', () => {
  const ok = normaliseNeeds([{ skillId: 'sw', minProficiency: 3 }, { skillId: 'bl', minProficiency: 1 }], name);
  assert.deepEqual(ok, { ok: true, needs: [{ skillId: 'bl', minProficiency: 1 }, { skillId: 'sw', minProficiency: 3 }] });
  assert.deepEqual(normaliseNeeds([]), { ok: true, needs: [] });
  assert.match((normaliseNeeds([{ skillId: 'sw', minProficiency: 1 }, { skillId: 'sw', minProficiency: 2 }], name) as { message: string }).message, /Swahili is listed twice/);
  assert.match((normaliseNeeds([{ skillId: 'sw', minProficiency: 6 }], name) as { message: string }).message, /Swahili: the minimum level must be from 1 to 5/);
  assert.match((normaliseNeeds([{ skillId: 'sw', minProficiency: 0 }], name) as { message: string }).message, /from 1 to 5/);
  assert.match((normaliseNeeds(['a', 'b', 'c', 'd', 'e', 'f'].map((s) => ({ skillId: s, minProficiency: 1 })), name) as { message: string }).message, /at most 5 skills/);
});

test('a person qualifies only when they hold every skill at the level asked', () => {
  const needs = [{ skillId: 'sw', minProficiency: 3 }, { skillId: 'bl', minProficiency: 1 }];
  const level = (m: Record<string, number>) => (id: string) => m[id] ?? 0;
  assert.equal(qualifies(needs, level({ sw: 3, bl: 1 })), true);
  assert.equal(qualifies(needs, level({ sw: 5, bl: 4 })), true);
  assert.equal(qualifies(needs, level({ sw: 2, bl: 5 })), false, 'Swahili below the level');
  assert.equal(qualifies(needs, level({ sw: 5 })), false, 'has no Billing at all');
  assert.equal(qualifies([], level({ sw: 5 })), false, 'a queue with no needs is "any skill", not a kind of work to qualify for');
});

test('the key is the same for the same needs in any order, and differs when a level differs', () => {
  const a = needKey([{ skillId: 'sw', minProficiency: 3 }, { skillId: 'bl', minProficiency: 1 }]);
  assert.equal(a, needKey([{ skillId: 'bl', minProficiency: 1 }, { skillId: 'sw', minProficiency: 3 }]));
  assert.notEqual(a, needKey([{ skillId: 'bl', minProficiency: 1 }, { skillId: 'sw', minProficiency: 4 }]));
  assert.equal(needKey([]), '');
});

test('needs read as plain words; level 1 is not written', () => {
  assert.equal(needName([{ skillId: 'sw', minProficiency: 1 }], name), 'Swahili');
  assert.equal(needName([{ skillId: 'sw', minProficiency: 3 }], name), 'Swahili 3+');
  assert.equal(needName([{ skillId: 'sw', minProficiency: 3 }, { skillId: 'bl', minProficiency: 1 }], name), 'Billing and Swahili 3+');
  assert.equal(needName([{ skillId: 'sw', minProficiency: 2 }, { skillId: 'bl', minProficiency: 1 }, { skillId: 't2', minProficiency: 4 }], name), 'Billing, Swahili 2+ and Tier 2 4+');
});

test('queues with the same needs are one kind of work; queues with none are not a kind', () => {
  const kinds = distinctNeeds([
    { queueId: 'q1', needs: [{ skillId: 'sw', minProficiency: 3 }] }, { queueId: 'q2', needs: [{ skillId: 'sw', minProficiency: 3 }] },
    { queueId: 'q3', needs: [{ skillId: 'sw', minProficiency: 1 }] }, { queueId: 'q4', needs: [] },
  ]);
  assert.equal(kinds.length, 2, 'Swahili 3+ and Swahili (any level) are different kinds');
  assert.deepEqual(kinds.find((k) => k.key === 'sw:3')!.queueIds, ['q1', 'q2']);
});

test('a group file cell lists skills with an optional level', () => {
  assert.deepEqual(parseSkillCell(''), { ok: true, items: [] });
  assert.deepEqual(parseSkillCell('Swahili'), { ok: true, items: [{ name: 'Swahili', minProficiency: 1 }] });
  assert.deepEqual(parseSkillCell('Swahili:3 | Billing'), { ok: true, items: [{ name: 'Swahili', minProficiency: 3 }, { name: 'Billing', minProficiency: 1 }] });
  assert.deepEqual(parseSkillCell('Tier 2 @ 4'), { ok: true, items: [{ name: 'Tier 2', minProficiency: 4 }] });
  assert.match((parseSkillCell('Swahili:9') as { message: string }).message, /level must be from 1 to 5/);
  assert.match((parseSkillCell(':3') as { message: string }).message, /no skill name/);
});

import { parseGroupFile, GROUP_FILE_TEMPLATE } from '../src/modules/groupRules.ts';
import { parseCsv } from '../src/modules/csv.ts';

test('the group file reads a skills column, and the template shows it', () => {
  const r = parseGroupFile(parseCsv(GROUP_FILE_TEMPLATE));
  assert.equal(r.errors.length, 0);
  assert.deepEqual(r.groups[0].queues[0].skills, [{ name: 'Hindi', minProficiency: 3 }, { name: 'Billing', minProficiency: 1 }]);
  assert.deepEqual(r.groups[0].queues[1].skills, []);
  const bad = parseGroupFile(parseCsv('group,queue,channel,skills\nG,Q,VOICE,Hindi:9\n'));
  assert.match(bad.errors[0].message, /Queue 'Q': Hindi: the level must be from 1 to 5/);
});

test('a queue can ask for any one of its skills', () => {
  const needs = [{ skillId: 'sw', minProficiency: 3 }, { skillId: 'bl', minProficiency: 1 }];
  assert.equal(qualifies(needs, (id) => (id === 'bl' ? 1 : 0), true), true);
  assert.equal(qualifies(needs, (id) => (id === 'sw' ? 2 : 0), true), false);
  assert.equal(needName(needs, name, true), 'Billing or Swahili 3+');
  assert.equal(distinctNeeds([{ queueId: 'a', needs }, { queueId: 'b', needs, any: true }]).length, 2);
});
