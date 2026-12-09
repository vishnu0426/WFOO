#!/usr/bin/env node
/**
 * SQL Server call reader. Runs on the customer's own network, reads their database with a read-only login using their own query, and
 * sends the 15-minute totals out to the WFM platform over HTTPS. Nothing connects into their network.
 *
 * The query returns: queue, day (YYYY-MM-DD text), time (HH:MM text), volume, and if known ahtSec and abandoned. See README.md.
 *
 *   set WFM_SQL_PASSWORD=...        (export on Linux) never put the password on the command line
 *   node index.mjs --server <host> --database <db> --user <read-only user> --query-file calls.sql --test
 *   node index.mjs ...same... --gateway <address> --connector <id> --key <api key> --history-from 2026-01-01 --once
 *   node index.mjs ...same... --gateway <address> --connector <id> --key <api key>          keeps yesterday and today up to date
 *
 * Options: --port (1433), --encrypt, --trust-server-certificate, --interval-seconds (900), --once
 */
import { readFile } from 'node:fs/promises';
import { prepareQuery, runHistory, runToday, toRows, addDays } from './lib.mjs';

function args() {
  const a = {}; const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) { a[argv[i].slice(2)] = argv[i + 1] === undefined || argv[i + 1].startsWith('--') ? true : argv[++i]; }
  return a;
}

const today = () => new Date().toLocaleDateString('sv-SE');     // the reader machine's own date, YYYY-MM-DD
const stamp = (m) => console.log(`[${new Date().toISOString()}] ${m}`);

async function openSqlServer(o) {
  const mssql = (await import('mssql')).default;
  const pool = await new mssql.ConnectionPool({
    server: o.server, port: o.port ? Number(o.port) : 1433, database: o.database, user: o.user, password: process.env.WFM_SQL_PASSWORD,
    options: { encrypt: !!o.encrypt, trustServerCertificate: !!o['trust-server-certificate'], readOnlyIntent: true },
    connectionTimeout: 15_000, requestTimeout: 120_000,
  }).connect();
  return {
    async query(text, params) {
      const req = pool.request();
      for (const [k, v] of Object.entries(params)) req.input(k, mssql.NVarChar, v);      // dates travel as YYYY-MM-DD text and are cast in the query, so no time zone can shift them
      return (await req.query(text)).recordset;
    },
    close: () => pool.close(),
  };
}

function poster(o) {
  return async (path, body) => {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(`${o.gateway}/api/v1/integrations/${o.connector}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${o.key}` }, body: JSON.stringify(body) });
        const text = await res.text();
        if (res.ok) return JSON.parse(text);
        let reason = text; try { reason = JSON.parse(text).error.message; } catch { /* not our error shape */ }
        throw Object.assign(new Error(`${path} was refused (${res.status}): ${reason}`), { final: res.status < 500 });
      } catch (e) { if (e.final || attempt >= 3) throw e; }
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  };
}

async function main() {
  const o = args();
  for (const k of ['server', 'database', 'user', 'query-file']) if (!o[k]) throw new Error(`Missing --${k}`);
  if (!process.env.WFM_SQL_PASSWORD) throw new Error('Set the WFM_SQL_PASSWORD environment variable.');
  if (!o.test) for (const k of ['gateway', 'connector', 'key']) if (!o[k]) throw new Error(`Missing --${k} (or use --test to only try the query)`);
  const sql = prepareQuery(await readFile(o['query-file'], 'utf8'));

  const db = await openSqlServer(o);
  try {
    if (o.test) {
      const raw = await db.query(sql, { from: addDays(today(), -1), to: today() });
      const { rows, rejected } = toRows(raw);
      console.log(`The query returned ${raw.length} row(s) for yesterday and today. Nothing was sent.`);
      console.table(rows.slice(0, 10));
      if (rejected.length) console.log(`${rejected.length} row(s) cannot be used, first: ${rejected[0].reason}`);
      return;
    }
    const post = poster(o);
    // history first, once; switched off in the platform it is refused, and today's figures carry on
    if (o['history-from']) {
      try { await runHistory({ db, post, sql, from: String(o['history-from']), today: today(), log: stamp }); }
      catch (e) { stamp(`history: ${e.message}`); if (o.once) process.exitCode = 1; }
    }
    const everyMs = Math.max(60, Number(o['interval-seconds'] ?? 900)) * 1000;
    do {
      try { await runToday({ db, post, sql, today: today(), log: stamp }); }
      catch (e) { stamp(`today: ${e.message}`); if (o.once) process.exitCode = 1; }
      if (!o.once) await new Promise((r) => setTimeout(r, everyMs));
    } while (!o.once);
  } finally { await db.close(); }
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
