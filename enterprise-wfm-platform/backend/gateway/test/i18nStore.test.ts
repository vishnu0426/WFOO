import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTranslations, english, forApps, holes, versionOf } from '../src/modules/i18nStore.ts';

test('the English source has the texts of all three apps, and the shared ones', () => {
  const en = english();
  const keys = Object.keys(en);
  assert.ok(keys.length > 5000, `${keys.length} texts`);
  for (const p of ['a.', 'p.', 'm.']) assert.ok(keys.some((k) => k.startsWith(p)), `no ${p} texts`);
  assert.ok('login.signIn' in en);
});

test('an app downloads its own texts and the shared ones, not another app\'s', () => {
  const all = { 'a.X.one': '1', 'p.Y.two': '2', 'm.Z.three': '3', 'nav.overview': 'Overview' };
  assert.deepEqual(Object.keys(forApps(all, ['a'])).sort(), ['a.X.one', 'nav.overview']);
  assert.deepEqual(Object.keys(forApps(all, ['p', 'm'])).sort(), ['m.Z.three', 'nav.overview', 'p.Y.two']);
});

test('translations are checked before they are saved: known key, not empty, same {placeholders}', () => {
  const en = english();
  const withHole = Object.entries(en).find(([, v]) => /\{count\}/.test(v) && holes(v) === 'count')!;
  const plain = Object.entries(en).find(([, v]) => !/\{/.test(v))!;
  const r = checkTranslations({
    [plain[0]]: 'bonjour', [withHole[0]]: withHole[1].replace(/\{count\}|[A-Za-z]+/g, (m) => (m === '{count}' ? m : 'x')), 'no.such.key': 'x', [Object.keys(en)[3]]: '   ',
    [withHole[0] + '_x']: 'y',
  });
  assert.equal(r.ok[plain[0]], 'bonjour');
  assert.equal(r.ok[withHole[0]], withHole[1].replace(/\{count\}|[A-Za-z]+/g, (m) => (m === '{count}' ? m : 'x')), '{count} kept: accepted');
  const why = Object.fromEntries(r.rejected.map((x) => [x.key, x.why]));
  assert.equal(why['no.such.key'], 'not a text we have');
  assert.equal(why[Object.keys(en)[3]], 'empty');
  const lost = checkTranslations({ [withHole[0]]: 'no placeholder here' });
  assert.match(lost.rejected[0].why, /must be count/);
  assert.equal(checkTranslations({ [plain[0]]: 'x'.repeat(2001) }).rejected[0].why, 'too long');
});

test('plural forms are checked against their base text', () => {
  const en = english();
  const one = Object.keys(en).find((k) => /_one$/.test(k));
  if (one) assert.deepEqual(Object.keys(checkTranslations({ [one.replace(/_one$/, '_few')]: 'x {count}' }).ok), [one.replace(/_one$/, '_few')]);
});

test('the version changes when a text does, so devices fetch the new one', () => {
  assert.equal(versionOf({ a: '1' }), versionOf({ a: '1' }));
  assert.notEqual(versionOf({ a: '1' }), versionOf({ a: '2' }));
});
