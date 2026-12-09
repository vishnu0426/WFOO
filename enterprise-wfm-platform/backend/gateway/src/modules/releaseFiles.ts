/**
 * Release notes that arrive with the code: backend/releases/<version>.json becomes a draft by itself. It never publishes and never emails.
 *
 *   not seen before                      a new draft
 *   draft nobody has touched             follows the file
 *   draft the Super Admin has edited     keeps their wording; only entries new to the file are added at the end
 *   already published                    entries new to the file arrive as a follow-up draft (2026.12.1, 2026.12.2 ...)
 *   draft the Super Admin deleted        stays deleted; only entries new to the file make a draft again
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { raw, withStartupLock } from '../db.ts';
import { config } from '../config.ts';
import { ReleaseBody, type ReleaseContent } from './releaseBody.ts';

type Item = ReleaseContent['items'][number];
type Check = ReleaseContent['checks'][number];
const checkKey = (c: Check) => `check:${c.text}`;
const WRITER = 'release file';

export function readReleaseFiles(dir: string): { name: string; hash: string; doc: ReleaseContent }[] {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    try {
      const text = fs.readFileSync(path.join(dir, file), 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
      const doc = ReleaseBody.parse(JSON.parse(text)), name = file.slice(0, -'.json'.length);
      if (doc.version !== name) throw new Error(`its version is "${doc.version}", so it must be named ${doc.version}.json`);
      out.push({ name, doc, hash: crypto.createHash('sha256').update(text).digest('hex') });
    } catch (e) {
      console.error(`[releases] ${file} was skipped: ${(e as Error).message}`);   // a bad file must never stop the server
    }
  }
  return out;
}

async function insert(version: string, d: ReleaseContent, items: Item[]): Promise<string> {
  const [row] = await raw<any>('INSERT INTO wfm.releases (version, title, summary, checks, items, service_notice, created_by) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7) RETURNING id',
    [version, d.title, d.summary, JSON.stringify(d.checks), JSON.stringify(items), d.serviceNotice, WRITER]);
  return row.id;
}

async function apply(name: string, hash: string, doc: ReleaseContent): Promise<void> {
  const [seen] = await raw<any>('SELECT hash, titles, release_id FROM wfm.release_files WHERE name = $1', [name]);
  if (seen?.hash === hash) return;

  // this month's releases: the file's own version and its follow-ups
  const month = await raw<any>(`SELECT id, version, status, checks, items FROM wfm.releases WHERE version = $1 OR starts_with(version, $1 || '.') ORDER BY created_at`, [name]);
  const published = new Set<string>(month.filter((r) => r.status === 'PUBLISHED').flatMap((r) => r.items.map((i: Item) => i.title)));
  const known = new Set<string>(seen?.titles ?? []);
  const fresh = doc.items.filter((i) => !known.has(i.title) && !published.has(i.title));
  const announced = new Set<string>(month.filter((r) => r.status === 'PUBLISHED').flatMap((r) => r.checks.map(checkKey)));
  const freshChecks = doc.checks.filter((c) => !known.has(checkKey(c)) && !announced.has(checkKey(c)));

  const targetId: string | null = seen ? seen.releaseId : month[0]?.id ?? null;
  const target = month.find((r) => r.id === targetId);
  let releaseId = targetId, untouched = false;

  if (target?.status === 'DRAFT') {
    const [t] = await raw<any>(`SELECT CASE WHEN f.name IS NULL THEN r.updated_at = r.created_at AND (r.created_by IS NULL OR r.created_by = $3) ELSE r.updated_at = f.synced_at END AS untouched
      FROM wfm.releases r LEFT JOIN wfm.release_files f ON f.name = $2 AND f.release_id = r.id WHERE r.id = $1`, [target.id, name, WRITER]);
    untouched = t.untouched === true;
    const items = untouched
      // what was taken out by hand before publishing, or from an earlier draft, is known but not here, and stays out
      ? doc.items.filter((i) => !published.has(i.title) && (!known.has(i.title) || target.items.some((x: Item) => x.title === i.title)))
      : [...target.items, ...fresh.filter((i) => !target.items.some((x: Item) => x.title === i.title))].slice(0, 40);
    const here = (c: Check) => target.checks.some((x: Check) => x.text === c.text);
    const checks = untouched
      ? doc.checks.filter((c) => !announced.has(checkKey(c)) && (!known.has(checkKey(c)) || here(c)))
      : [...target.checks, ...freshChecks.filter((c) => !here(c))].slice(0, 10);
    if (untouched && items.length) {
      const followUp = target.version !== name;
      await raw('UPDATE wfm.releases SET title = $2, summary = $3, checks = $4::jsonb, items = $5::jsonb, service_notice = $6, updated_at = now() WHERE id = $1',
        [target.id, followUp ? `${doc.title.slice(0, 130)} (update)` : doc.title, followUp ? '' : doc.summary, JSON.stringify(checks), JSON.stringify(items), doc.serviceNotice]);
    } else if (!untouched && (items.length > target.items.length || checks.length > target.checks.length)) {
      await raw('UPDATE wfm.releases SET items = $2::jsonb, checks = $3::jsonb, updated_at = now() WHERE id = $1', [target.id, JSON.stringify(items), JSON.stringify(checks)]);
    }
  } else if (fresh.length) {
    if (!month.length) releaseId = await insert(name, { ...doc, checks: freshChecks }, fresh);   // everything the first time; only the new after a deletion
    else {
      let n = 1;
      while (month.some((r) => r.version === `${name}.${n}`)) n++;
      releaseId = await insert(`${name}.${n}`, { ...doc, title: `${doc.title.slice(0, 130)} (update)`, summary: '', checks: freshChecks }, fresh);
    }
    untouched = true;
  }

  const titles = JSON.stringify([...new Set([...known, ...doc.items.map((i) => i.title), ...doc.checks.map(checkKey)])]);
  await raw(`INSERT INTO wfm.release_files (name, hash, titles, release_id, synced_at)
    VALUES ($1, $2, $3::jsonb, $4::uuid, CASE WHEN $5 THEN (SELECT updated_at FROM wfm.releases WHERE id = $4::uuid) END)
    ON CONFLICT (name) DO UPDATE SET hash = excluded.hash, titles = excluded.titles, release_id = excluded.release_id, synced_at = excluded.synced_at, loaded_at = now()`,
    [name, hash, titles, releaseId, untouched]);
}

/** Reads the files and brings the drafts up to date. Safe to call often, and from several processes at once. */
export async function loadReleaseFiles(dir: string = config.releasesDir): Promise<void> {
  const files = readReleaseFiles(dir);
  if (!files.length) return;
  await withStartupLock(async () => {
    for (const f of files) await apply(f.name, f.hash, f.doc).catch((e) => console.error(`[releases] ${f.name}: ${e.message}`));
  });
}
