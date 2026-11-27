/**
 * Builds the English source catalogue the gateway serves and measures coverage against: every text of the administrator app (a.), the employee portal (p.) and the phone app (m.),
 * plus the shared hand-written ones. It also seeds Hindi and Arabic with the hand translations in scripts/i18n-seed, without overwriting anything already in their files.
 *
 *   npx tsx scripts/i18n-extract.ts --app admin|portal|mobile     (moves text out of the screens; safe to repeat)
 *   npx tsx scripts/i18n-build.ts                                  (this: writes backend/gateway/i18n/en.json)
 *   python scripts/i18n-translate.py es fr de ...                  (machine-translates what a language lacks; needs: pip install argostranslate)
 */
import fs from 'node:fs';
import path from 'node:path';
import { en as admin } from '../src/i18n/en';
import { hi } from './i18n-seed/hi';
import { ar } from './i18n-seed/ar';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'backend/gateway/i18n');
const readJson = (p: string): Record<string, string> => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8')); } catch { return {}; } };

const strings: Record<string, string> = { ...admin, ...readJson('employee-portal/src/i18n/en.generated.json'), ...readJson('mobile/src/i18n/en.generated.json'), ...readJson('superadmin-portal/src/i18n/en.generated.json') };
// Text that sits in module-level lists (tabs, menus, status names) is looked up by its own English wording: key x.<text> (see tx() in each app's i18n). The lists are written by i18n-extract.
for (const list of ['src/i18n/module-level-admin.txt', 'employee-portal/src/i18n/module-level-portal.txt', 'mobile/src/i18n/module-level-mobile.txt', 'superadmin-portal/src/i18n/module-level-superadmin.txt', 'backend/gateway/i18n/server-messages.txt']) {
  let raw = ''; try { raw = fs.readFileSync(path.join(ROOT, list), 'utf8'); } catch { continue; }
  for (const line of raw.split(/\r?\n/)) { const i = line.indexOf(': '); const text = i > 0 ? line.slice(i + 2).trim() : ''; if (text && !('x.' + text in strings)) strings['x.' + text] = text; }
}
fs.mkdirSync(OUT, { recursive: true });
const sorted = Object.fromEntries(Object.entries(strings).sort(([a], [b]) => a.localeCompare(b)));
fs.writeFileSync(path.join(OUT, 'en.json'), JSON.stringify({ _meta: { generated: new Date().toISOString().slice(0, 10), keys: Object.keys(sorted).length }, strings: sorted }, null, 1) + '\n');

for (const [lang, seed] of [['hi', hi], ['ar', ar]] as const) {
  const file = path.join(OUT, `${lang}.json`);
  let have: { _meta?: Record<string, unknown>; strings: Record<string, string> } = { strings: {} };
  try { have = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new */ }
  have.strings = { ...seed, ...have.strings };
  have._meta = { ...(have._meta ?? {}), machine: have._meta?.machine ?? false };
  fs.writeFileSync(file, JSON.stringify(have, null, 1) + '\n');
}
console.log(`en.json: ${Object.keys(sorted).length} texts (a.* ${Object.keys(sorted).filter((k) => k.startsWith('a.')).length}, p.* ${Object.keys(sorted).filter((k) => k.startsWith('p.')).length}, m.* ${Object.keys(sorted).filter((k) => k.startsWith('m.')).length})`);
