/**
 * Builds the CSS for dark mode, high contrast and text size, from the colour and size classes the screens actually use.
 *
 *   npx tsx scripts/make-theme-css.ts            writes themeOverrides.css for the admin app, the employee portal and the Super Admin portal
 *
 * Why generated, and why additive: the screens write their colours as classes like text-[#6B6B6B] and bg-[#FAFAF8]. Rather than rewrite thousands of them (and risk the default
 * look), every colour class in use gets a matching override that applies ONLY when the page says data-mode="dark" and/or data-contrast="high", and every text-size class gets one
 * that applies ONLY when data-size says compact or large. With none of those set, none of this CSS matches anything, so the default look is exactly what it was.
 * Run it again whenever new colours or sizes are added to the screens (the scripts/check-theme-css check fails if the file is out of date).
 */
import fs from 'node:fs';
import path from 'node:path';
import { darkOf, highContrastOf, hexToHsl, sizeOf, type Role } from '../src/services/theme';

const ROOT = path.resolve(import.meta.dirname, '..');
const TARGETS = [{ src: 'src', out: 'src/themeOverrides.css' }, { src: 'employee-portal/src', out: 'employee-portal/src/themeOverrides.css' }, { src: 'superadmin-portal/src', out: 'superadmin-portal/src/themeOverrides.css' }];

const UTILS: Record<string, { role: Role; prop: (variant: string) => string | null; child?: boolean }> = {
  text: { role: 'text', prop: () => 'color' },
  bg: { role: 'surface', prop: () => 'background-color' },
  border: { role: 'line', prop: () => 'border-color' },
  'border-t': { role: 'line', prop: () => 'border-top-color' }, 'border-b': { role: 'line', prop: () => 'border-bottom-color' },
  'border-l': { role: 'line', prop: () => 'border-left-color' }, 'border-r': { role: 'line', prop: () => 'border-right-color' },
  'border-s': { role: 'line', prop: () => 'border-inline-start-color' }, 'border-e': { role: 'line', prop: () => 'border-inline-end-color' },
  'border-x': { role: 'line', prop: () => 'border-inline-color' }, 'border-y': { role: 'line', prop: () => 'border-block-color' },
  divide: { role: 'line', prop: () => 'border-color', child: true },
  ring: { role: 'line', prop: () => '--tw-ring-color' },
  outline: { role: 'line', prop: () => 'outline-color' },
  decoration: { role: 'text', prop: () => 'text-decoration-color' },
  caret: { role: 'text', prop: () => 'caret-color' },
  fill: { role: 'text', prop: () => 'fill' }, stroke: { role: 'text', prop: () => 'stroke' },
  from: { role: 'surface', prop: () => '--tw-gradient-from' }, via: { role: 'surface', prop: () => '--tw-gradient-via' }, to: { role: 'surface', prop: () => '--tw-gradient-to' },
};

const PSEUDO: Record<string, string> = { hover: ':hover', focus: ':focus', 'focus-visible': ':focus-visible', 'focus-within': ':focus-within', active: ':active', disabled: ':disabled', enabled: ':enabled', first: ':first-child', last: ':last-child', odd: ':nth-child(odd)', even: ':nth-child(even)', placeholder: '::placeholder', 'group-hover': ':is(:where(.group):hover *)', 'group-focus': ':is(:where(.group):focus *)' };
const MEDIA: Record<string, string> = { sm: '40rem', md: '48rem', lg: '64rem', xl: '80rem', '2xl': '96rem' };

const esc = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => '\\' + c);
const expand = (h: string) => (h.length === 4 ? '#' + [...h.slice(1)].map((c) => c + c).join('') : h).toLowerCase();

interface Tok { raw: string; variants: string[]; util: string; hex: string; alpha: number | null }

function parse(raw: string): Tok | null {
  const m = /^((?:[a-z0-9-]+:)*)(text|bg|border(?:-[tblrxyse])?|divide|ring|outline|decoration|caret|fill|stroke|from|via|to)-(?:\[(#[0-9A-Fa-f]{3}|#[0-9A-Fa-f]{6})\]|(white))(?:\/(\d{1,3}))?$/.exec(raw);
  if (!m) return null;
  const hex = m[4] ? '#ffffff' : expand(m[3]);
  return { raw, variants: m[1] ? m[1].slice(0, -1).split(':') : [], util: m[2], hex, alpha: m[5] ? Number(m[5]) / 100 : null };
}

const CANDIDATE = /(?:[a-z0-9-]+:)*(?:text|bg|border(?:-[tblrxyse])?|divide|ring|outline|decoration|caret|fill|stroke|from|via|to)-(?:\[#[0-9A-Fa-f]{3,8}\]|white)(?:\/\d{1,3})?/g;
const SIZE_CANDIDATE = /(?:[a-z0-9-]+:)*text-(?:\[\d+px\]|xs|sm|base|lg|xl|2xl|3xl)(?![\w-])/g;
const NAMED: Record<string, number> = { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, '2xl': 24, '3xl': 30 };

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out); } else if (/\.tsx$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}

/** The CSS rule for one class token under `scope` (a prefix such as :root[data-mode=dark]), or null when a variant is not one we know. */
function rule(t: Tok, scope: string, decl: (prop: string) => string, util: (typeof UTILS)[string]): string | null {
  let suffix = '', media: string | null = null;
  for (const v of t.variants) {
    if (PSEUDO[v]) suffix += PSEUDO[v]; else if (MEDIA[v]) media = MEDIA[v]; else return null;
  }
  const sel = `${scope} .${esc(t.raw)}${suffix}${util.child ? ' > :not(:last-child)' : ''}`;
  const body = `${sel}{${decl(util.prop(''))!}}`;
  return media ? `@media (min-width:${media}){${body}}` : body;
}

const value = (hex: string, alpha: number | null) => {
  if (alpha === null) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255} / ${alpha})`;
};

function build(srcDir: string): { css: string; colours: number; sizes: number; skipped: string[] } {
  const colourToks = new Map<string, Tok>(), sizeToks = new Set<string>(), skipped: string[] = [];
  for (const f of walk(path.join(ROOT, srcDir))) {
    const text = fs.readFileSync(f, 'utf8');
    for (const c of text.match(CANDIDATE) ?? []) { if (colourToks.has(c)) continue; const t = parse(c); if (t) colourToks.set(c, t); else skipped.push(c); }
    for (const c of text.match(SIZE_CANDIDATE) ?? []) sizeToks.add(c);
  }
  const dark: string[] = [], hcLight: string[] = [], hcDark: string[] = [], sizeLarge: string[] = [], sizeCompact: string[] = [];
  const D = ':root[data-mode=dark]', HL = ':root[data-contrast=high]:not([data-mode=dark])', HD = ':root[data-mode=dark][data-contrast=high]';
  for (const t of [...colourToks.values()].sort((a, b) => a.raw.localeCompare(b.raw))) {
    const u = UTILS[t.util];
    const dk = darkOf(t.hex, u.role);
    const [, , l] = hexToHsl(t.hex);
    // white text stays white (it sits on brand and status colours), and a near-black overlay stays dark
    // a solid fill that is dark or saturated (a green button, a grey dot, a dark tooltip) carries white text and reads on a dark page as it is: only light surfaces are turned
    const solidFill = u.role === 'surface' && l < 0.55;
    const keepAsIs = ((t.util === 'text' || t.util === 'fill' || t.util === 'stroke') && t.hex === '#ffffff') || solidFill;
    const emit = (scope: string, hex: string, into: string[]) => { const r = rule(t, scope, (prop) => `${prop}:${value(hex, t.alpha)}`, u); if (r) into.push(r); else skipped.push(t.raw); };
    if (!keepAsIs) emit(D, dk, dark);
    const hl = highContrastOf(t.hex, u.role, false);
    if (hl !== t.hex) emit(HL, hl, hcLight);
    const hd = highContrastOf(dk, u.role, true);
    if (hd !== dk && !keepAsIs) emit(HD, hd, hcDark);
    void l;
  }
  const sizes = new Set<string>();
  for (const raw of [...sizeToks].sort()) {
    const m = /^((?:[a-z0-9-]+:)*)text-(?:\[(\d+)px\]|(xs|sm|base|lg|xl|2xl|3xl))$/.exec(raw);
    if (!m) continue;
    const px = m[2] ? Number(m[2]) : NAMED[m[3]];
    const variants = m[1] ? m[1].slice(0, -1).split(':') : [];
    for (const [size, into] of [['large', sizeLarge], ['compact', sizeCompact]] as const) {
      const to = sizeOf(px, size);
      if (to === px) continue;
      const r = rule({ raw, variants, util: 'text', hex: '#000000', alpha: null }, `:root[data-size=${size}]`, () => `font-size:${to}px`, UTILS.text);
      if (r) { into.push(r); sizes.add(raw); }
    }
  }
  const head = `/* GENERATED by scripts/make-theme-css.ts: do not edit by hand. Dark mode, high contrast and text size for the colour and size classes the screens use.\n * Every rule is scoped to data-mode / data-contrast / data-size on the page, so with none of them set this file changes nothing. */\n`;
  const css = head + ['/* dark mode */', ...dark, '/* high contrast, light */', ...hcLight, '/* high contrast, dark */', ...hcDark, '/* text size: large */', ...sizeLarge, '/* text size: compact */', ...sizeCompact].join('\n') + '\n';
  return { css, colours: colourToks.size, sizes: sizes.size, skipped: [...new Set(skipped)] };
}

const check = process.argv.includes('--check');
let stale = false;
for (const t of TARGETS) {
  const out = path.join(ROOT, t.out);
  if (!fs.existsSync(path.join(ROOT, t.src))) continue;
  const r = build(t.src);
  if (check) { const have = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : ''; if (have !== r.css) { stale = true; console.error(`${t.out} is out of date: run npx tsx scripts/make-theme-css.ts`); } continue; }
  fs.writeFileSync(out, r.css);
  console.log(`${t.out}: ${r.colours} colour classes, ${r.sizes} size classes, ${(r.css.length / 1024).toFixed(0)} KB${r.skipped.length ? `; left out (variant not handled): ${r.skipped.slice(0, 8).join(', ')}${r.skipped.length > 8 ? ` and ${r.skipped.length - 8} more` : ''}` : ''}`);
}
if (stale) process.exit(1);
