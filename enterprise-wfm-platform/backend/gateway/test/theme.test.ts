import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as server from '../src/modules/theme.ts';
import * as screen from '../../../src/services/theme.ts';

const { checkBrand, contrast, cssVars, effectiveTheme, hoverOf, PRESETS, BUILT_IN_BRAND_HOVER, darkOf, highContrastOf, sizeOf, brandForDark, onBrand, resolveDisplay, DARK_SURFACE, NO_PERSONAL } = server;

test('contrast follows WCAG: black on white is 21, a colour on itself is 1', () => {
  assert.equal(contrast('#000000', '#ffffff'), 21);
  assert.equal(contrast('#336699', '#336699'), 1);
});

test('every ready-made brand colour passes against white', () => {
  for (const p of PRESETS) if (p.brand) assert.ok(contrast(p.brand, '#ffffff') >= 4.5, `${p.label} ${contrast(p.brand, '#ffffff')}`);
});

test('a brand colour must be #RRGGBB and dark enough for white text; a too-light one gets a darker suggestion that passes', () => {
  assert.equal(checkBrand('#1d4ed8').ok, true);
  assert.equal(checkBrand('#1D4ED8').ok, true, 'upper case is fine and is stored lower case');
  assert.equal((checkBrand('#1D4ED8') as { brand: string }).brand, '#1d4ed8');
  for (const bad of ['blue', '#fff', '1d4ed8', '#12345g', '']) assert.equal(checkBrand(bad).ok, false, bad);
  const light = checkBrand('#ffcc00');
  assert.equal(light.ok, false);
  const sug = (light as { suggestion?: string }).suggestion!;
  assert.ok(sug && checkBrand(sug).ok, `suggestion ${sug} passes`);
  assert.match((light as { message: string }).message, /too light/);
});

test('hover: today\'s black keeps its #333333, other colours get a shade that still carries white text', () => {
  assert.equal(hoverOf('#171717'), BUILT_IN_BRAND_HOVER);
  for (const p of PRESETS) if (p.brand) assert.ok(contrast(hoverOf(p.brand), '#ffffff') >= 4.5, p.label);
});

test('nothing chosen means nothing is overridden: today\'s look', () => {
  assert.deepEqual(cssVars({ brand: null }), {});
  assert.deepEqual(cssVars({ brand: '#171717' }), {});
  assert.deepEqual(Object.keys(cssVars({ brand: '#1d4ed8' })).sort(), ['--brand', '--brand-hover', '--on-brand', '--primary', '--ring']);
  assert.equal(cssVars({ brand: '#1d4ed8' })['--brand'], '#1d4ed8');
});

test('what an organisation sees: own choices, then the platform default, then the built-in look; locked sees the platform default', () => {
  const platform = { brand: '#0f766e', font: 'system' as const };
  assert.deepEqual(effectiveTheme(null, null, false), { brand: null, font: 'inter', productName: null, preset: null, mode: 'light', textSize: 'comfortable', language: 'en', source: 'BUILT_IN' });
  assert.equal(effectiveTheme(null, platform, false).brand, '#0f766e');
  assert.equal(effectiveTheme(null, platform, false).source, 'PLATFORM_DEFAULT');
  const own = { brand: '#1d4ed8', font: null, productName: 'Acme Workforce', preset: 'ocean', mode: null, textSize: null, language: null };
  const e = effectiveTheme(own, platform, false);
  assert.deepEqual([e.brand, e.font, e.productName, e.source], ['#1d4ed8', 'system', 'Acme Workforce', 'ORGANISATION']);   // font not chosen: follows the platform default
  const locked = effectiveTheme(own, platform, true);
  assert.deepEqual([locked.brand, locked.font, locked.productName, locked.source], ['#0f766e', 'system', 'Acme Workforce', 'LOCKED_DEFAULT']);
  assert.equal(effectiveTheme(own, null, true).source, 'BUILT_IN', 'locked with no platform default is the built-in look');
});

test('mode and text size follow the same order: own choice, platform default, then light and comfortable', () => {
  const platform = { mode: 'dark' as const, textSize: 'large' as const };
  assert.deepEqual([effectiveTheme(null, platform, false).mode, effectiveTheme(null, platform, false).textSize], ['dark', 'large']);
  assert.deepEqual([effectiveTheme({ mode: 'light', textSize: null }, platform, false).mode, effectiveTheme({ mode: 'light', textSize: null }, platform, false).textSize], ['light', 'large']);
  assert.deepEqual([effectiveTheme({ mode: 'light' }, platform, true).mode, effectiveTheme({ mode: 'light' }, platform, true).textSize], ['dark', 'large'], 'locked: the platform default');
});

test('dark mode mirrors lightness and keeps hue: white becomes the page colour, text stays readable on it', () => {
  assert.equal(darkOf('#ffffff'), '#121212');
  assert.ok(contrast(darkOf('#171717', 'text'), darkOf('#ffffff')) >= 12, 'main text on the page stays strongly readable');
  assert.ok(contrast(darkOf('#6b6b6b', 'text'), darkOf('#ffffff')) >= 4.5, 'muted text on the page stays readable');
  assert.ok(contrast(darkOf('#2a7553', 'text'), darkOf('#eaf5ef')) >= 4.5, 'success text on its tinted background');
  assert.ok(contrast(darkOf('#bc3f3f', 'text'), darkOf('#fcebec')) >= 4.5, 'critical text on its tinted background');
  const c = darkOf('#eaf5ef');
  assert.ok(parseInt(c.slice(3, 5), 16) > parseInt(c.slice(1, 3), 16), 'a pale green stays green (green channel above red)');
});

test('high contrast pushes greys apart and leaves status colours and surfaces alone', () => {
  assert.equal(highContrastOf('#6b6b6b', 'text', false), '#404040');
  assert.equal(highContrastOf('#171717', 'text', false), '#171717');
  assert.equal(highContrastOf('#e5e5e0', 'line', false), '#737373');
  assert.equal(highContrastOf('#2f7d5a', 'text', false), '#2f7d5a', 'a colour with meaning is not touched');
  assert.equal(highContrastOf('#fafaf8', 'surface', false), '#fafaf8');
  assert.equal(highContrastOf(darkOf('#6b6b6b', 'text'), 'text', true), '#e6e6e6');
  assert.ok(contrast(highContrastOf('#6b6b6b', 'text', false), '#ffffff') > contrast('#6b6b6b', '#ffffff'));
});

test('text size: comfortable is today, large adds about two pixels, compact takes one off the bigger sizes', () => {
  for (const px of [9, 10, 11, 12, 13, 14, 16, 22]) assert.equal(sizeOf(px, 'comfortable'), px);
  assert.deepEqual([12, 13, 16].map((p) => sizeOf(p, 'large')), [14, 15, 18]);
  assert.deepEqual([10, 12, 13, 16].map((p) => sizeOf(p, 'compact')), [10, 12, 12, 15]);
});

test('on a dark page the brand colour is lightened until it reads, and the text on it is chosen to read', () => {
  assert.equal(brandForDark(null), '#e5e5e0');
  assert.equal(brandForDark('#171717'), '#e5e5e0');
  for (const p of PRESETS) if (p.brand) { const b = brandForDark(p.brand); assert.ok(contrast(b, DARK_SURFACE) >= 4.5, `${p.label} ${b}`); assert.ok(contrast(onBrand(b), b) >= 4.5, `${p.label} text on it`); }
  assert.equal(onBrand('#1d4ed8'), '#ffffff');
  assert.equal(onBrand('#e5e5e0'), '#171717');
});

test('css variables in dark mode always set a readable brand colour', () => {
  assert.deepEqual(cssVars({ brand: null }, false), {});
  const d = cssVars({ brand: null }, true);
  assert.equal(d['--brand'], '#e5e5e0');
  assert.equal(d['--on-brand'], '#171717');
  assert.equal(cssVars({ brand: '#1d4ed8' }, false)['--on-brand'], '#ffffff');
});

test('which mode, contrast and size apply: the person\'s own choice first, else the organisation\'s; system reads the computer', () => {
  const e = { mode: 'system' as const, textSize: 'large' as const };
  assert.deepEqual(resolveDisplay(e, NO_PERSONAL, { systemDark: true, systemHighContrast: false }), { dark: true, high: false, size: 'large' });
  assert.deepEqual(resolveDisplay(e, NO_PERSONAL, { systemDark: false, systemHighContrast: true }), { dark: false, high: true, size: 'large' });
  assert.deepEqual(resolveDisplay(e, { mode: 'light', contrast: 'normal', textSize: 'compact' }, { systemDark: true, systemHighContrast: true }), { dark: false, high: false, size: 'compact' });
  assert.deepEqual(resolveDisplay({ mode: 'light', textSize: 'comfortable' }, { mode: 'dark', contrast: 'high', textSize: 'org' }, { systemDark: false, systemHighContrast: false }), { dark: true, high: true, size: 'comfortable' });
});

test('every copy of the theme rules is the same code', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n').replace(/^\/\*\*[\s\S]*?\*\/\n/, '');
  const base = read('../../../src/services/theme.ts');
  for (const rel of ['../src/modules/theme.ts', '../../../superadmin-portal/src/theme.ts', '../../../employee-portal/src/theme.ts', '../../../mobile/src/lib/themeRules.ts']) assert.equal(read(rel), base, rel);
  assert.deepEqual(server.PRESETS, screen.PRESETS);
  assert.deepEqual(server.checkBrand('#ffcc00'), screen.checkBrand('#ffcc00'));
});
