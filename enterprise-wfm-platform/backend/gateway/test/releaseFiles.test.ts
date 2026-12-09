/**
 * Release notes that ship with the code. The first part needs nothing; the second writes to the database named by TEST_DATABASE_URL.
 *   DATABASE_URL=postgres://... TEST_DATABASE_URL=postgres://... npx tsx --test test/releaseFiles.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('the release files in the code', () => {
  it('are all readable, named after their version, and point only at real screens', async () => {
    const { ReleaseBody } = await import('../src/modules/releaseBody.ts');
    const page = fs.readFileSync(path.join(root, 'superadmin-portal/src/ReleaseNotesPage.tsx'), 'utf8');
    const screens = new Set([...page.slice(page.indexOf('const SCREENS'), page.indexOf('const inputCls')).matchAll(/\['([a-z-]+(?:\/[a-z-]+)?)',/g)].map((m) => m[1]));
    const dir = path.join(root, 'backend/releases');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    assert.ok(files.length > 0);
    for (const f of files) {
      const doc = ReleaseBody.parse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
      assert.equal(`${doc.version}.json`, f);
      assert.ok(doc.items.filter((i) => i.highlight).length <= 3, `${f}: three highlights at most`);
      assert.equal(new Set(doc.items.map((i) => i.title)).size, doc.items.length, `${f}: every change needs its own title`);
      for (const i of [...doc.items, ...doc.checks]) assert.ok(!i.screen || screens.has(i.screen), `${f}: "${i.screen}" is not a screen`);
    }
  });
});

describe('turning a file into a draft', { skip: !process.env.TEST_DATABASE_URL }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'releases-'));
  const V = `2099.${process.pid}`;
  const entry = (title: string, body = '') => ({ kind: 'NEW', title, body });
  const write = (items: object[], title = 'January') => fs.writeFileSync(path.join(dir, `${V}.json`), JSON.stringify({ version: V, title, checks: [{ text: 'Mind this.' }], items }));
  let db: typeof import('../src/db.ts'), load: () => Promise<void>;
  const month = async () => (await db.raw<any>(`SELECT id, version, status, title, checks, items FROM wfm.releases WHERE version = $1 OR starts_with(version, $1 || '.') ORDER BY created_at`, [V]));
  const titles = (r: { items: { title: string }[] }) => r.items.map((i) => i.title);

  after(async () => {
    if (!db) return;
    await db.raw(`DELETE FROM wfm.release_files WHERE name = $1`, [V]);
    await db.raw(`DELETE FROM wfm.releases WHERE version = $1 OR starts_with(version, $1 || '.')`, [V]);
    await db.pool.end();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('makes a draft, once, and follows the file while nobody has touched it', async () => {
    db = await import('../src/db.ts');
    await db.migrate();
    const files = await import('../src/modules/releaseFiles.ts');
    load = () => files.loadReleaseFiles(dir);
    write([entry('One')]);
    await Promise.all([load(), load(), load()]);
    let all = await month();
    assert.equal(all.length, 1);
    assert.equal(all[0].status, 'DRAFT');
    write([entry('One', 'better words'), entry('Two')], 'January, more');
    await load();
    all = await month();
    assert.equal(all.length, 1);
    assert.equal(all[0].title, 'January, more');
    assert.deepEqual(titles(all[0]), ['One', 'Two']);
    assert.equal(all[0].items[0].body, 'better words');
  });

  it('keeps what the Super Admin changed and only adds what is new, again and again', async () => {
    const [r] = await month();
    await db.raw(`UPDATE wfm.releases SET title = 'My own headline', items = $2::jsonb, updated_at = now() + interval '1 second' WHERE id = $1`, [r.id, JSON.stringify([r.items[0]])]);   // "Two" removed by hand
    write([entry('One', 'ignored'), entry('Two'), entry('Three')]);
    await load();
    write([entry('One', 'ignored'), entry('Two'), entry('Three'), entry('Four')]);
    await load();
    const [now] = await month();
    assert.equal(now.title, 'My own headline');
    assert.deepEqual(titles(now), ['One', 'Three', 'Four']);
    assert.equal(now.items[0].body, 'better words');
  });

  it('never changes a published release: what is new arrives as a follow-up draft', async () => {
    const [r] = await month();
    await db.raw(`UPDATE wfm.releases SET status = 'PUBLISHED', published_at = now() WHERE id = $1`, [r.id]);
    write([entry('One'), entry('Two'), entry('Three'), entry('Four'), entry('Five')]);
    await load();
    let all = await month();
    assert.equal(all.length, 2);
    assert.deepEqual(titles(all[0]), ['One', 'Three', 'Four']);
    assert.equal(all[1].version, `${V}.1`);
    assert.equal(all[1].status, 'DRAFT');
    assert.deepEqual(titles(all[1]), ['Five']);
    assert.deepEqual(all[1].checks, [], 'a thing to check that was already published is not repeated');
    write([entry('One'), entry('Two'), entry('Three'), entry('Four'), entry('Five'), entry('Six')]);
    await load();
    all = await month();
    assert.equal(all.length, 2);
    assert.deepEqual(titles(all[1]), ['Five', 'Six'], 'the untouched follow-up follows the file, without what is already published');
  });

  it('leaves a deleted draft deleted, until the file has something new', async () => {
    await db.raw(`DELETE FROM wfm.releases WHERE version = $1`, [`${V}.1`]);
    write([entry('One'), entry('Two'), entry('Three'), entry('Four'), entry('Five'), entry('Six', 'reworded')]);
    await load();
    assert.equal((await month()).length, 1);
    write([entry('One'), entry('Five'), entry('Six'), entry('Seven')]);
    await load();
    const all = await month();
    assert.equal(all.length, 2);
    assert.deepEqual(titles(all[1]), ['Seven']);
  });

  it('does not bring back the entries of a deleted first draft', async () => {
    await db.raw(`DELETE FROM wfm.release_files WHERE name = $1`, [V]);
    await db.raw(`DELETE FROM wfm.releases WHERE version = $1 OR starts_with(version, $1 || '.')`, [V]);
    write([entry('One'), entry('Two')]);
    await load();
    await db.raw(`DELETE FROM wfm.releases WHERE version = $1`, [V]);
    write([entry('One'), entry('Two'), entry('Three')]);
    await load();
    const all = await month();
    assert.equal(all.length, 1);
    assert.deepEqual(titles(all[0]), ['Three']);
    await db.raw(`INSERT INTO wfm.releases (version, title, items) VALUES ($1, 'second', '[]')`, [`${V}.1`]);   // leave two for the next check
  });

  it('skips a broken file without stopping anything', async () => {
    fs.writeFileSync(path.join(dir, 'broken.json'), '{ not json');
    await load();
    assert.equal((await month()).length, 2);
  });
});
