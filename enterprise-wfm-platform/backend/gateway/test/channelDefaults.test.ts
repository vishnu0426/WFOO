import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelFamily, defaultConcurrency, isDeferrable, isLiveText, CHANNELS } from '../src/modules/channelDefaults.ts';
import { channelOf, normalise, parseCsv, type QueueRef } from '../src/modules/csv.ts';
import { parseGroupFile } from '../src/modules/groupRules.ts';

const group = { chatConcurrency: 4, messagingConcurrency: 6, smsConcurrency: 8, deferrableConcurrency: 3 };

test('a new queue starts with its group\'s capacity for the channel, else the usual', () => {
  assert.equal(defaultConcurrency('CHAT', group), 4);
  assert.equal(defaultConcurrency('MESSAGING', group), 6);
  assert.equal(defaultConcurrency('SMS', group), 8);
  assert.equal(defaultConcurrency('EMAIL', group), 3);
  assert.equal(defaultConcurrency('BACKOFFICE', group), 3);
  assert.equal(defaultConcurrency('CHAT'), 2);
  assert.equal(defaultConcurrency('MESSAGING', null), 3);
  assert.equal(defaultConcurrency('SMS', {}), 4);
  assert.equal(defaultConcurrency('EMAIL'), 1, 'one at a time unless the group says otherwise: how staffing has always worked');
  assert.equal(defaultConcurrency('MESSAGING', { messagingConcurrency: 0 }), 3, 'nonsense is ignored');
  for (const c of ['VOICE', 'VIDEO']) assert.equal(defaultConcurrency(c, group), 1, `${c} is one at a time`);
});

test('the seven channels, and which are live text, which are worked later', () => {
  assert.deepEqual([...CHANNELS], ['VOICE', 'VIDEO', 'CHAT', 'MESSAGING', 'SMS', 'EMAIL', 'BACKOFFICE']);
  assert.deepEqual(CHANNELS.filter(isLiveText), ['CHAT', 'MESSAGING', 'SMS']);
  assert.deepEqual(CHANNELS.filter(isDeferrable), ['EMAIL', 'BACKOFFICE']);
});

test('channel families: voice and video, the live text channels, email, work items', () => {
  assert.equal(channelFamily('VIDEO'), 'VOICE');
  assert.equal(channelFamily('SMS'), 'TEXT');
  assert.equal(channelFamily('MESSAGING'), 'TEXT');
  assert.equal(channelFamily('EMAIL'), 'EMAIL');
  assert.equal(channelFamily('BACKOFFICE'), 'BACKOFFICE');
});

test('files name channels in the words phone systems use', () => {
  assert.equal(channelOf('Messaging'), 'MESSAGING');
  assert.equal(channelOf('WhatsApp'), 'MESSAGING');
  assert.equal(channelOf('SMS'), 'SMS');
  assert.equal(channelOf('Text message'), 'SMS');
  assert.equal(channelOf('Video'), 'VIDEO');
  assert.equal(channelOf('Web Chat'), 'CHAT');
  assert.equal(channelOf('Ticket'), 'BACKOFFICE');
});

const queues: QueueRef[] = [
  { id: 'm', name: 'WA', code: 'WA', ahtDefault: 300, channel: 'MESSAGING' }, { id: 'c', name: 'Chat', code: 'C', ahtDefault: 300, channel: 'CHAT' },
  { id: 'v', name: 'Calls', code: 'V', ahtDefault: 300, channel: 'VOICE' }, { id: 'e', name: 'Mail', code: 'E', ahtDefault: 300, channel: 'EMAIL' },
];

test('a word from the same family is not a mismatch (chat for a messaging or SMS queue, video for a voice queue); another family is', () => {
  const csv = parseCsv(['queue,date,interval,volume,channel',
    'WA,2026-03-31,09:00,5,chat', 'Chat,2026-03-31,09:00,5,sms', 'Calls,2026-03-31,09:00,5,video',
    'Chat,2026-03-31,09:15,5,voice', 'Mail,2026-03-31,09:00,5,ticket'].join('\n'));
  const r = normalise(csv, { queues });
  assert.equal(r.records.length, 5);
  assert.deepEqual(r.channelNotes.map((n) => [n.queueId, n.fileValue]).sort(), [['c', 'voice'], ['e', 'ticket']]);
});

test('the group file accepts video and SMS queues, and names the allowed channels when one is wrong', () => {
  const csv = 'group,description,site,timezone,service_level_goal,answer_seconds,shrinkage_percent,occupancy,queue,channel,aht,aliases\n'
    + 'Digital,,,,,,,,Video help,VIDEO,600,\nDigital,,,,,,,,Texts,SMS,200,\nDigital,,,,,,,,Pigeons,PIGEON,200,\n';
  const r = parseGroupFile(parseCsv(csv));
  assert.deepEqual(r.groups[0].queues.map((q) => q.channel), ['VIDEO', 'SMS']);
  assert.match(r.errors[0].message, /VOICE, VIDEO, CHAT, MESSAGING, SMS, EMAIL or BACKOFFICE/);
});
