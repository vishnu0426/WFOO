/**
 * The SQL Server reader without the network or the database, so all of it can be tested on its own (test.mjs).
 * `db.query(sql, { from, to })` returns the rows; `post(path, body)` sends to the gateway and returns its answer.
 */

export const MAX_LIVE_ROWS = 5000;          // the gateway's limit for one /live request
export const MAX_HISTORY_ROWS = 50_000;     // and for one /backfill request; each becomes one item to review

const WRITES = /\b(insert|update|delete|merge|drop|alter|create|truncate|exec|execute|grant|revoke|into|backup|restore|shutdown)\b/i;

/**
 * The customer's query must be a single SELECT (or WITH ... SELECT). This catches mistakes; what really protects the database is that the
 * login can only read. {from} and {to} (both days included) become parameters.
 */
export function prepareQuery(text) {
  const q = String(text ?? '').trim().replace(/;+\s*$/, '').trim();
  if (!q) throw new Error('The query file is empty.');
  const bare = q.replace(/'(?:[^']|'')*'/g, "''").replace(/\[[^\]]*\]/g, '[x]');     // ignore words inside quotes and [names]
  if (!/^(select|with)\b/i.test(bare)) throw new Error('The query must start with SELECT (or WITH).');
  if (bare.includes(';')) throw new Error('Use a single query with no semicolons inside it.');
  if (/--|\/\*/.test(bare)) throw new Error('Leave comments out of the query.');
  const word = WRITES.exec(bare);
  if (word) throw new Error(`The query may only read. Remove '${word[0]}'.`);
  if (!q.includes('{from}') || !q.includes('{to}')) throw new Error('Put {from} and {to} in the query, so only the days asked for are read.');
  return q.replace(/\{from\}/g, 'CAST(@from AS date)').replace(/\{to\}/g, 'CAST(@to AS date)');
}

const blank = (v) => v === null || v === undefined || v === '';

/**
 * Database rows -> rows for the gateway. Column names are matched ignoring case. A blank or zero handle time is left out (the queue's usual
 * handle time is used then), and so is a blank abandoned count. Rows that cannot be used are counted and the first reason given.
 */
export function toRows(raw) {
  const rows = [], rejected = [];
  raw.forEach((record, i) => {
    const r = Object.fromEntries(Object.entries(record).map(([k, v]) => [k.toLowerCase(), v]));
    const bad = (reason) => rejected.push({ index: i, reason });
    for (const name of ['queue', 'day', 'time', 'volume']) if (!(name in r)) throw new Error(`The query returns no column named ${name}. It needs queue, day, time and volume.`);
    if (r.day instanceof Date || r.time instanceof Date) throw new Error('day and time must be text. Use CONVERT(char(10), t, 23) AS [day] and CONVERT(char(5), t, 108) AS [time].');
    const queue = String(r.queue ?? '').trim(), day = String(r.day ?? '').trim(), time = String(r.time ?? '').trim();
    if (!queue) return bad('no queue name');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}/.test(time)) return bad(`day or time not readable ('${day}' '${time}')`);
    const volume = blank(r.volume) ? NaN : Number(r.volume);
    if (!Number.isFinite(volume) || volume < 0) return bad(`call count not usable (${r.volume})`);
    const row = { queue, day, time: time.slice(0, 5), volume: Math.round(volume) };
    const aht = Number(r.ahtsec);
    if (!blank(r.ahtsec) && Number.isFinite(aht) && aht > 0) row.ahtSec = Math.round(aht);
    const abandoned = Number(r.abandoned);
    if (!blank(r.abandoned) && Number.isFinite(abandoned) && abandoned >= 0) row.abandoned = Math.round(abandoned);
    rows.push(row);
  });
  return { rows, rejected };
}

/** Days as YYYY-MM-DD, counted in whole days with no time zone involved. */
export const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

const note = (log, rejected) => { if (rejected.length) log(`  ${rejected.length} row(s) left out, first: ${rejected[0].reason}`); };

/** Actual calls: yesterday and today, saved straight in. Reading the same days again is safe, so there is no position to remember. */
export async function runToday({ db, post, sql, today, log = console.log }) {
  const raw = await db.query(sql, { from: addDays(today, -1), to: today });
  const { rows, rejected } = toRows(raw);
  note(log, rejected);
  let accepted = 0; const errors = [];
  for (let i = 0; i < rows.length; i += MAX_LIVE_ROWS) {
    const out = await post('/live', { rows: rows.slice(i, i + MAX_LIVE_ROWS) });
    accepted += out.accepted ?? 0; errors.push(...(out.errors ?? []));
  }
  log(`Today: read ${raw.length} row(s), saved ${accepted}${errors.length ? `, ${errors.length} turned away: ${errors[0].message}` : ''}.`);
  return { read: raw.length, accepted, rejected, errors };
}

/** Past history: from a chosen day, read a week at a time and sent for review. Nothing reaches the forecasts until a person commits it. */
export async function runHistory({ db, post, sql, from, today, log = console.log }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || from > today) throw new Error(`The history start day must be YYYY-MM-DD and not after today (got '${from}').`);
  let buffer = [], read = 0, staged = 0, unmatched = 0, parts = 0, firstUnmatched = '';
  const rejected = [];
  const send = async (rows) => {
    const out = await post('/backfill', { rows, through: today });
    parts++; staged += out.rowsMapped ?? 0; unmatched += out.mappingErrorCount ?? 0; firstUnmatched ||= out.mappingErrors?.[0] ?? '';
  };
  for (let start = from; start <= today; start = addDays(start, 7)) {
    const end = addDays(start, 6) < today ? addDays(start, 6) : today;
    const raw = await db.query(sql, { from: start, to: end });
    read += raw.length;
    const week = toRows(raw);
    buffer = buffer.concat(week.rows); rejected.push(...week.rejected);
    while (buffer.length >= MAX_HISTORY_ROWS) { await send(buffer.slice(0, MAX_HISTORY_ROWS)); buffer = buffer.slice(MAX_HISTORY_ROWS); }
  }
  if (buffer.length) await send(buffer);
  note(log, rejected);
  log(parts ? `History: read ${read} row(s) from ${from}, ${staged} waiting for review in ${parts} import(s)${unmatched ? `. ${unmatched} not matched to a queue: ${firstUnmatched}` : ''}.`
    : `History: the query returned no rows from ${from}.`);
  return { read, staged, unmatched, parts, rejected };
}
