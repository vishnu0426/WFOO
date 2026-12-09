/**
 * Reads interval rows straight from a customer's PostgreSQL, SQL Server or Oracle database. Oracle runs it in a read-only transaction too. The admin writes one SELECT; we run it with a time
 * limit and a row cap. PostgreSQL runs it in a read-only transaction. SQL Server has none, so the query is checked for words that change
 * things and run in a transaction that is always rolled back. Other engines go through a relay inside the customer's network.
 */
import pg from 'pg';
import { resolveSafe } from '../../netGuard.ts';
import { MAX_DB_ROWS, prepareOracleQuery, prepareQuery, prepareSqlServerQuery } from './pullRules.ts';
import { certHint, dbSsl } from './dbTls.ts';
import net from 'node:net';
import { natsTlsOptions } from './natsTls.ts';

/** The few things we use from a database client, so tests can supply a fake instead of a server. */
export interface DbClientLike {
  connect(): Promise<unknown>;
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; fields?: { name: string }[] }>;
  end(): Promise<unknown>;
}

export async function readPostgres(
  config: Record<string, any>, from: string, to: string, limit = MAX_DB_ROWS, client?: DbClientLike,
): Promise<{ rows: Record<string, unknown>[]; columns: string[] }> {
  const { text, params } = prepareQuery(config.query, from, to, limit);
  const host = String(config.host ?? '').trim(), port = Number(config.port) || 5432;
  if (!host || !config.database || !config.username) throw new Error('The connector needs a host, a database name and a username.');
  // the connection goes to an address that was checked (never this server's own network unless an administrator listed it: see netGuard.ts), not to whatever the name answers later
  const target = client ? null : await resolveSafe(host);
  const db: DbClientLike = client ?? new pg.Client({
    host: target!.address, port, database: String(config.database), user: String(config.username), password: String(config.password ?? ''),
    ssl: dbSsl(config, host),
    connectionTimeoutMillis: 10_000, statement_timeout: 60_000, query_timeout: 65_000, application_name: 'wfm-connector',
  });
  try { await db.connect(); } catch (e: any) { throw new Error(`Could not connect to ${host}:${port}: ${e.message}${certHint(e.message)}`); }
  try {
    await db.query('BEGIN READ ONLY');
    let res;
    try { res = await db.query(text, params); }
    catch (e: any) { throw new Error(`The database rejected the query: ${e.message}`); }
    finally { await db.query('ROLLBACK').catch(() => {}); }
    if (res.rows.length > limit) throw new Error(`More than ${limit.toLocaleString()} rows came back. Narrow the query, or load fewer weeks of history.`);
    return { rows: res.rows, columns: (res.fields ?? []).map((f) => f.name) };
  } finally { await db.end().catch(() => {}); }
}

/** The few things we use from SQL Server, so tests can supply a fake. `read` runs one batch and always rolls it back. */
export interface SqlServerLike {
  connect(): Promise<unknown>;
  read(text: string, params: { from: string; to: string }): Promise<{ rows: any[]; columns: string[] }>;
  end(): Promise<unknown>;
}

/** The driver settings. The connection goes to the checked address; the certificate must still match the name that was typed. */
export function sqlServerConfig(config: Record<string, any>, host: string, address: string) {
  const encrypt = config.ssl !== 'off';     // encrypted unless someone chose otherwise
  const tls = natsTlsOptions(config);
  return {
    server: address, port: Number(config.port) || 1433, database: String(config.database), user: String(config.username), password: String(config.password ?? ''),
    options: {
      encrypt, trustServerCertificate: !tls.rejectUnauthorized, appName: 'wfm-connector', readOnlyIntent: true,
      ...(net.isIP(host) ? {} : { serverName: host }),
      ...(tls.ca ? { cryptoCredentialsDetails: { ca: tls.ca } } : {}),
    },
    connectionTimeout: 10_000, requestTimeout: 60_000, pool: { max: 1 },
  };
}

async function openSqlServer(config: Record<string, any>, host: string): Promise<SqlServerLike> {
  const target = await resolveSafe(host);
  const mssql = (await import('mssql')).default;
  const pool = new mssql.ConnectionPool(sqlServerConfig(config, host, target.address));
  return {
    connect: () => pool.connect(),
    async read(text, params) {
      const tx = new mssql.Transaction(pool);
      await tx.begin();
      try {
        const req = new mssql.Request(tx);
        req.input('from', mssql.NVarChar, params.from); req.input('to', mssql.NVarChar, params.to);     // dates travel as text and are cast in the query
        const res = await req.query(text);
        return { rows: res.recordset ?? [], columns: Object.keys(res.recordset?.columns ?? {}) };
      } finally { await tx.rollback().catch(() => {}); }
    },
    end: () => pool.close(),
  };
}

export async function readSqlServer(
  config: Record<string, any>, from: string, to: string, limit = MAX_DB_ROWS, client?: SqlServerLike,
): Promise<{ rows: Record<string, unknown>[]; columns: string[] }> {
  const text = prepareSqlServerQuery(config.query, limit);
  const host = String(config.host ?? '').trim(), port = Number(config.port) || 1433;
  if (!host || !config.database || !config.username) throw new Error('The connector needs a host, a database name and a username.');
  if (host.includes('\\')) throw new Error('For a named instance, give only the server name as the host and put the instance\'s port number in Port.');
  const db = client ?? await openSqlServer(config, host);
  try { await db.connect(); } catch (e: any) { throw new Error(`Could not connect to ${host}:${port}: ${e.message}${certHint(e.message)}`); }
  try {
    let res;
    try { res = await db.read(text, { from, to }); }
    catch (e: any) { throw new Error(`The database rejected the query: ${e.message}`); }
    if (res.rows.length > limit) throw new Error(`More than ${limit.toLocaleString()} rows came back. Narrow the query, or load fewer weeks of history.`);
    if (res.rows.slice(0, 100).some((r) => r.day instanceof Date || r.time instanceof Date)) throw new Error('day and time must be text. Use CONVERT(char(10), t, 23) AS [day] and CONVERT(char(5), t, 108) AS [time].');
    return res;
  } finally { await db.end().catch(() => {}); }
}

/** The few things we use from Oracle, so tests can supply a fake. `read` runs the query in a read-only transaction. */
export interface OracleLike {
  connect(): Promise<unknown>;
  read(text: string, binds: Record<string, string>, maxRows: number): Promise<{ rows: any[]; columns: string[] }>;
  end(): Promise<unknown>;
}

/** The driver settings. Unencrypted, the connection goes to the checked address; encrypted, the name is kept so the certificate can be checked against it. */
export function oracleConfig(config: Record<string, any>, host: string, address: string) {
  const tls = config.ssl === 'require';
  const at = tls ? host : address.includes(':') ? `[${address}]` : address;
  const ca = String(config.tlsCaCert ?? '').trim();
  return {
    user: String(config.username), password: String(config.password ?? ''),
    connectString: `${tls ? 'tcps' : 'tcp'}://${at}:${Number(config.port) || (tls ? 2484 : 1521)}/${String(config.database).trim()}`,
    connectTimeout: 10, ...(tls && ca ? { walletContent: ca } : {}),
  };
}

async function openOracle(config: Record<string, any>, host: string): Promise<OracleLike> {
  const target = await resolveSafe(host);
  const oracledb = (await import('oracledb')).default;     // "thin" mode: no Oracle software is needed on this machine
  let conn: any = null;
  return {
    async connect() { conn = await oracledb.getConnection(oracleConfig(config, host, target.address)); conn.callTimeout = 60_000; },
    async read(text, binds, maxRows) {
      await conn.execute('SET TRANSACTION READ ONLY');
      try {
        const res = await conn.execute(text, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT, maxRows });
        return { rows: res.rows ?? [], columns: (res.metaData ?? []).map((m: any) => m.name) };
      } finally { await conn.rollback().catch(() => {}); }
    },
    async end() { await conn?.close(); },
  };
}

/** Oracle sends unquoted names back in capitals (QUEUE, AHTSEC). Our names are given their usual spelling; any other all-capitals name goes to lower case. */
const OUR_NAMES: Record<string, string> = { queue: 'queue', queueid: 'queueId', day: 'day', time: 'time', slot: 'slot', volume: 'volume', ahtsec: 'ahtSec', abandoned: 'abandoned' };
const oracleName = (n: string) => OUR_NAMES[n.toLowerCase()] ?? (n === n.toUpperCase() ? n.toLowerCase() : n);

export async function readOracle(
  config: Record<string, any>, from: string, to: string, limit = MAX_DB_ROWS, client?: OracleLike,
): Promise<{ rows: Record<string, unknown>[]; columns: string[] }> {
  const { text, binds } = prepareOracleQuery(config.query, from, to);
  const host = String(config.host ?? '').trim(), port = Number(config.port) || (config.ssl === 'require' ? 2484 : 1521);
  if (!host || !config.database || !config.username) throw new Error('The connector needs a host, a service name and a username.');
  if (!/^[A-Za-z0-9_.$#-]+$/.test(String(config.database).trim())) throw new Error('The service name may only hold letters, digits, dots and underscores.');
  const db = client ?? await openOracle(config, host);
  try { await db.connect(); } catch (e: any) { throw new Error(`Could not connect to ${host}:${port}: ${e.message}${certHint(e.message)}`); }
  try {
    let res;
    try { res = await db.read(text, binds, limit + 1); }
    catch (e: any) { throw new Error(`The database rejected the query: ${e.message}`); }
    if (res.rows.length > limit) throw new Error(`More than ${limit.toLocaleString()} rows came back. Narrow the query, or load fewer weeks of history.`);
    const rows = res.rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [oracleName(k), v])));
    if (rows.slice(0, 100).some((r) => r.day instanceof Date || r.time instanceof Date)) throw new Error("day and time must be text. Use TO_CHAR(t, 'YYYY-MM-DD') AS day and TO_CHAR(t, 'HH24:MI') AS time.");
    return { rows, columns: res.columns.map(oracleName) };
  } finally { await db.end().catch(() => {}); }
}

export type AnyDbClient = DbClientLike | SqlServerLike | OracleLike;

/** One read, whichever database the connector is for. */
export const readDatabase = (presetId: string, config: Record<string, any>, from: string, to: string, limit?: number, client?: AnyDbClient) =>
  presetId === 'DATABASE_SQLSERVER_PULL' ? readSqlServer(config, from, to, limit, client as SqlServerLike | undefined)
    : presetId === 'DATABASE_ORACLE_PULL' ? readOracle(config, from, to, limit, client as OracleLike | undefined)
      : readPostgres(config, from, to, limit, client as DbClientLike | undefined);
