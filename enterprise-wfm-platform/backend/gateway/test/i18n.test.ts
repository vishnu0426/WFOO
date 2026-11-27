import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { directionOf, pickLanguage, registerCatalog, translate, tx, setLanguage } from '../../../src/i18n/index.ts';
import { en } from '../../../src/i18n/en.ts';
import { hi } from '../../../scripts/i18n-seed/hi.ts';
import { ar } from '../../../scripts/i18n-seed/ar.ts';
import { KNOWN_LANGUAGES, languageInfo, validLanguageId } from '../../../src/i18n/languages.ts';

registerCatalog('hi', hi); registerCatalog('ar', ar);
const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const plural = /_(zero|one|two|few|many|other)$/;
const ROOT = join(import.meta.dirname, '../../..');

test('the hand translations (Hindi, Arabic) only use keys English has, with the same {placeholders}', () => {
  const base = (k: string) => k.replace(plural, '');
  for (const [name, cat] of [['hi', hi], ['ar', ar]] as const) {
    for (const [k, v] of Object.entries(cat)) {
      const e = en[k] ?? en[base(k)] ?? Object.entries(en).find(([ek]) => base(ek) === base(k))?.[1];
      assert.ok(e !== undefined, `${name} has an unknown key ${k}`);
      if (!plural.test(k)) assert.equal(holes(v), holes(e), `${name} ${k} placeholders`);
    }
  }
});

test('every text a screen asks for exists in the English catalogue (a typo would show the key)', () => {
  const missing: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) { if (!/node_modules|[\\/]i18n$|platform$/.test(p)) walk(p); continue; }
      if (!/\.tsx?$/.test(f) || /\.test\./.test(f)) continue;
      const src = readFileSync(p, 'utf8');
      for (const m of src.matchAll(/\b(?:tr|tx|txt|tOr|t)\(\s*(["'])([A-Za-z][\w.-]*)\1/g)) {
        const key = m[2];
        if (!(key in en) && !(key + '_other' in en)) missing.push(`${p.replace(ROOT, '')}: ${key}`);
      }
    }
  };
  walk(join(ROOT, 'src'));
  assert.deepEqual(missing.slice(0, 10), [], `${missing.length} texts are asked for but not in the catalogue`);
});

test('every sidebar section and screen has a name to translate', () => {
  const src = readFileSync(join(ROOT, 'src/components/layout/NavigationSidebar.tsx'), 'utf8');
  const ids = [...src.matchAll(/\bid: '([a-z-]+)'(?: as NavigationModule)?,\s*(?:label|\s*label)/g)].map((m) => m[1]);
  assert.ok(ids.length >= 50, `found ${ids.length} ids`);
  for (const id of ids) assert.ok(`nav.${id}` in en, `nav.${id} is missing from the English text`);
});

test('text comes back in the language, falls back to English for what is not translated, and to the key for what is unknown', () => {
  assert.equal(translate('en', 'login.signIn'), 'Sign in');
  assert.equal(translate('hi', 'login.signIn'), 'साइन इन करें');
  assert.equal(translate('ar', 'login.signIn'), 'تسجيل الدخول');
  assert.equal(translate('hi', 'no.such.key'), 'no.such.key');
  assert.equal(translate('xx', 'login.signIn'), 'Sign in', 'a language we do not have is English');
  registerCatalog('fr', { 'login.signIn': 'Se connecter' });
  assert.equal(translate('fr', 'login.signIn'), 'Se connecter');
  assert.equal(translate('fr', 'login.password'), 'Password', 'what a language lacks is English');
});

test('{placeholders} are filled in, nothing prints as "undefined", and a count picks the language\'s own plural form', () => {
  assert.equal(translate('en', 'login.locked', { time: '14:30' }), 'Too many failed sign-ins. You can try again in 14:30.');
  assert.equal(translate('en', 'login.locked', { time: undefined }), 'Too many failed sign-ins. You can try again in .');
  assert.equal(translate('en', 'mfa.recoveryLeft', { count: 1 }), '1 recovery code left.');
  assert.equal(translate('en', 'mfa.recoveryLeft', { count: 4 }), '4 recovery codes left.');
  assert.equal(translate('ar', 'mfa.recoveryLeft', { count: 0 }), 'لم يتبقَّ أي رمز استرداد.');
  assert.equal(translate('ar', 'mfa.recoveryLeft', { count: 2 }), 'تبقّى رمزا استرداد.');
  assert.equal(translate('ar', 'mfa.recoveryLeft', { count: 5 }), 'تبقّت 5 رموز استرداد.');
  assert.equal(translate('ar', 'mfa.recoveryLeft', { count: 12 }), 'تبقّى 12 رمز استرداد.');
});

test('the language to start in: own choice, then the organisation\'s, then the browser\'s, then English; only languages we have', () => {
  assert.equal(pickLanguage('hi', ['ar'], 'es'), 'hi');
  assert.equal(pickLanguage(null, ['ar'], 'es'), 'es');
  assert.equal(pickLanguage(null, ['fr-FR', 'ar-EG'], null), 'fr');
  assert.equal(pickLanguage(null, ['pt-BR'], null, ['pt', 'en']), 'pt');
  assert.equal(pickLanguage(null, ['fr'], 'es', ['en', 'hi']), 'en', 'a language the server does not have is skipped');
  assert.equal(pickLanguage('xx!', [], null), 'en');
});

test('right-to-left languages, and names for the common ones', () => {
  for (const id of ['ar', 'he', 'fa', 'ur']) assert.equal(directionOf(id), 'rtl', id);
  for (const id of ['en', 'hi', 'zh', 'ja', 'sw']) assert.equal(directionOf(id), 'ltr', id);
  assert.equal(languageInfo('pt-BR').label, 'Português');
  assert.equal(languageInfo('qq').label, 'qq');
  assert.ok(KNOWN_LANGUAGES.length >= 50);
  assert.equal(new Set(KNOWN_LANGUAGES.map((l) => l.id)).size, KNOWN_LANGUAGES.length, 'no language twice');
  assert.ok(validLanguageId('pt-BR') && validLanguageId('zh-Hant') && !validLanguageId('../x') && !validLanguageId('EN'));
});

test('every copy of the language list is the same file', () => {
  const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
  const base = read('src/i18n/languages.ts');
  for (const rel of ['backend/gateway/src/modules/languages.ts', 'employee-portal/src/i18n/languages.ts', 'mobile/src/i18n/languages.ts', 'superadmin-portal/src/languages.ts', 'superadmin-portal/src/i18n/languages.ts']) assert.equal(read(rel), base, rel);
});

test('tx(): a text kept in a module-level list follows the language, and stays as written when it has no translation', () => {
  registerCatalog('xx', { 'x.Waiting for a manager': 'Esperando a un responsable' });
  setLanguage('xx', false);
  assert.equal(tx('Waiting for a manager'), 'Esperando a un responsable');
  assert.equal(tx('Something nobody translated'), 'Something nobody translated');
  assert.equal(tx(''), '');
  setLanguage('en', false);
  assert.equal(tx('Waiting for a manager'), 'Waiting for a manager');
});

test('every fixed server message is in the catalogue, so the apps can show it in the person\'s language', () => {
  const cat = JSON.parse(readFileSync(join(ROOT, 'backend/gateway/i18n/en.json'), 'utf8')).strings as Record<string, string>;
  const lines = readFileSync(join(ROOT, 'backend/gateway/i18n/server-messages.txt'), 'utf8').split(/\r?\n/).filter(Boolean);
  assert.ok(lines.length > 250, 'the list was found');
  for (const line of lines) { const m = line.slice(line.indexOf(': ') + 2); assert.equal(cat['x.' + m], m, m); }
});
