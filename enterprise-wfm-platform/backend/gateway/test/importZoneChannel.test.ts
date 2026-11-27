import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slotMover, trailingOffset, validZone } from '../src/modules/zoneShift.ts';
import { channelOf, detectFormat, normalise, parseCsv, parseMinute, type QueueRef } from '../src/modules/csv.ts';

const queues: QueueRef[] = [
  { id: 'q-voice', name: 'Support Voice', code: 'SV', ahtDefault: 300, channel: 'VOICE' },
  { id: 'q-chat', name: 'Support Chat', code: 'SC', ahtDefault: 500, channel: 'CHAT' },
];

test('a file in Nairobi time lands three hours earlier in UTC', () => {
  const m = slotMover('Africa/Nairobi', 'UTC');
  assert.deepEqual(m.move('2026-03-31', 9 * 60 + 15), { day: '2026-03-31', slot: 25 });       // 09:15 +03 = 06:15 UTC
  assert.deepEqual(m.move('2026-03-31', 30), { day: '2026-03-30', slot: 86 });                // 00:30 +03 = 21:30 UTC the day before
});

test('a half-hour offset moves by whole 15-minute slots', () => {
  const m = slotMover('Asia/Kolkata', 'UTC');
  assert.deepEqual(m.move('2026-03-31', 9 * 60), { day: '2026-03-31', slot: 14 });            // 09:00 +05:30 = 03:30 UTC
  const back = slotMover('UTC', 'Asia/Kolkata');
  assert.deepEqual(back.move('2026-03-31', 20 * 60), { day: '2026-04-01', slot: 6 });         // 20:00 UTC = 01:30 next day
});

test('daylight saving: the same wall-clock hour is a different instant either side of the change', () => {
  const m = slotMover('America/New_York', 'UTC');
  assert.deepEqual(m.move('2026-03-07', 12 * 60), { day: '2026-03-07', slot: 68 });           // EST -5: 17:00 UTC
  assert.deepEqual(m.move('2026-03-09', 12 * 60), { day: '2026-03-09', slot: 64 });           // EDT -4: 16:00 UTC
});

test('same zone, or no file zone, moves nothing', () => {
  assert.deepEqual(slotMover('Africa/Nairobi', 'Africa/Nairobi').move('2026-03-31', 600), { day: '2026-03-31', slot: 40 });
  assert.deepEqual(slotMover(null, 'Africa/Nairobi').move('2026-03-31', 600), { day: '2026-03-31', slot: 40 });
});

test('a time that carries its own offset is moved by that offset', () => {
  const m = slotMover(null, 'UTC');
  assert.deepEqual(m.moveFromOffset('2026-03-31', 9 * 60 + 15, 180), { day: '2026-03-31', slot: 25 });
  assert.deepEqual(m.moveFromOffset('2026-03-31', 60, 180), { day: '2026-03-30', slot: 88 });
});

test('trailing offsets are read only after a time', () => {
  assert.equal(trailingOffset('2026-03-31T09:15:00+03:00'), 180);
  assert.equal(trailingOffset('2026-03-31T09:15:00Z'), 0);
  assert.equal(trailingOffset('2026-03-31 09:15 -0530'), -330);
  assert.equal(trailingOffset('03/31/2026 09:15'), null);
  assert.equal(trailingOffset('31-03-2026'), null);
  assert.equal(trailingOffset('2026-03-31'), null);
});

test('zone names are checked', () => {
  assert.equal(validZone('Africa/Nairobi'), true);
  assert.equal(validZone('Mars/Olympus'), false);
});

test('parseMinute still reads times with a trailing offset or fractions', () => {
  assert.equal(parseMinute('2026-03-31T09:15:00.000Z'), 9 * 60 + 15);
  assert.equal(parseMinute('09:15:00+03:00'), 9 * 60 + 15);
  assert.equal(parseMinute('9:15 PM'), 21 * 60 + 15);
});

test('a one-column start time in month/day/year, with an end time, a channel and a handled volume, imports', () => {
  const csv = parseCsv([
    'start_time_interval,end_time_interval,queue_name,channel,handled_volume,aht',
    '03/31/2026 09:00,03/31/2026 09:15,Support Voice,voice,42,300',
    '03/31/2026 09:15,03/31/2026 09:30,Support Voice,Voice,47,296',
    '03/31/2026 09:30,03/31/2026 09:45,Support Voice,voice,50,290',
  ].join('\n'));
  const r = normalise(csv, { dateFormat: 'mdy', queues });
  assert.equal(r.errors.length, 0);
  assert.deepEqual(r.records.map((x) => [x.day, x.slot, x.volume]), [['2026-03-31', 36, 42], ['2026-03-31', 37, 47], ['2026-03-31', 38, 50]]);
  assert.equal(r.channelNotes.length, 0);
  const d = detectFormat(csv, 'export.csv', queues);
  assert.equal(d.intervalMinutes.value, 15);
  assert.equal(d.endColumn, 'end_time_interval');
  assert.equal(d.channel.column, 'channel');
});

test('importing from another zone shifts the days and slots', () => {
  const csv = parseCsv(['queue,date,interval,volume', 'Support Voice,2026-03-31,00:30,10', 'Support Voice,2026-03-31,09:15,20'].join('\n'));
  const r = normalise(csv, { queues, fileZone: 'Africa/Nairobi', targetZone: 'UTC' });
  assert.deepEqual(r.records.map((x) => [x.day, x.slot]), [['2026-03-30', 86], ['2026-03-31', 25]]);
});

test('an hourly file moves cleanly across a half-hour shift', () => {
  const csv = parseCsv(['queue,date,interval,volume', 'Support Voice,2026-03-31,09:00,40'].join('\n'));
  const r = normalise(csv, { queues, intervalMin: 60, fileZone: 'UTC', targetZone: 'Asia/Kolkata' });
  assert.deepEqual(r.records.map((x) => [x.day, x.slot, x.volume]), [['2026-03-31', 58, 10], ['2026-03-31', 59, 10], ['2026-03-31', 60, 10], ['2026-03-31', 61, 10]]);   // 14:30 to 15:30
});

test('timestamps with an offset ignore the zone chosen for the file', () => {
  const csv = parseCsv(['queue,timestamp,volume', 'Support Voice,2026-03-31T09:15:00+03:00,5'].join('\n'));
  const r = normalise(csv, { queues, fileZone: 'America/New_York', targetZone: 'UTC' });
  assert.deepEqual(r.records.map((x) => [x.day, x.slot]), [['2026-03-31', 25]]);
  assert.equal(detectFormat(csv, 'x.csv', queues).timeZone.offsetInFile, true);
});

test('a channel that does not match the queue is noted once per queue and value, and the rows are still read', () => {
  const csv = parseCsv(['queue,date,interval,volume,channel', 'Support Chat,2026-03-31,09:00,5,voice', 'Support Chat,2026-03-31,09:15,6,Voice', 'Support Chat,2026-03-31,09:30,7,chat', 'Support Chat,2026-03-31,09:45,7,pigeon'].join('\n'));
  const r = normalise(csv, { queues });
  assert.equal(r.records.length, 4);
  const voice = r.channelNotes.find((n) => n.fileValue === 'voice')!;
  assert.equal(voice.rows, 2);
  assert.equal(voice.queueChannel, 'CHAT');
  assert.equal(r.channelNotes.find((n) => n.fileValue === 'pigeon')!.queueChannel, null);
  assert.equal(r.channelNotes.length, 2);   // 'voice' and 'Voice' are one file value, 'pigeon' is unknown
});

test('channel words map to our four channels', () => {
  assert.equal(channelOf('Web Chat'), 'CHAT');
  assert.equal(channelOf('E-mail'), 'EMAIL');
  assert.equal(channelOf('Ticket'), 'BACKOFFICE');
  assert.equal(channelOf('Phone'), 'VOICE');
  assert.equal(channelOf('carrier pigeon'), null);
});

test('a time column with no dates in it is still not a date column', () => {
  const csv = parseCsv(['queue,time,volume', 'Support Voice,09:00,5'].join('\n'));
  const r = normalise(csv, { queues });
  assert.match(r.errors[0].message, /No date column/);
});
