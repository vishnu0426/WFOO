/**
 * Moves the English text out of the screens into one catalogue, so every language is a matching catalogue.
 *
 *   npx tsx scripts/i18n-extract.ts --app admin|portal|mobile|superadmin [--dry]
 *
 * What it rewrites (render-time text only, so the result is the same English until a language is chosen):
 *   - text between JSX tags ("Save changes"), with simple {values} turned into {placeholders}
 *   - the attributes people read: title, placeholder, aria-label, alt, label, hint, tip, sub, confirmLabel, ...
 *   - string literals inside JSX expressions (busy ? 'Saving…' : 'Save') and in label/title/... properties and setError/setNotice(...) calls INSIDE functions
 * What it leaves alone, and reports: text in module-level constants (it would be frozen in the language the page started in) and anything it cannot turn into a plain template.
 * Each piece of text gets a key like LoginView.signInToContinue; the same text in the same file shares a key. The catalogue is written to <app>/i18n/en.generated.json
 * and every changed file imports `t as tr` from the app's i18n module. Safe to run again: text that is already tr('...') is not touched.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const APPS: Record<string, { root: string; src: string; out: string; i18nImport: (file: string) => string; prefix: string; skip: RegExp[] }> = {
  admin: { root: 'src', src: 'src', out: 'src/i18n/en.generated.json', prefix: 'a', skip: [/[\\/]i18n[\\/]/, /[\\/]components[\\/]platform[\\/]/, /\.test\./, /themeOverrides/], i18nImport: (f) => rel(f, 'src/i18n') },
  portal: { root: 'employee-portal/src', src: 'employee-portal/src', out: 'employee-portal/src/i18n/en.generated.json', prefix: 'p', skip: [/[\\/]i18n[\\/]/, /\.test\./], i18nImport: (f) => rel(f, 'employee-portal/src/i18n') },
  superadmin: { root: 'superadmin-portal/src', src: 'superadmin-portal/src', out: 'superadmin-portal/src/i18n/en.generated.json', prefix: 's', skip: [/[\\/]i18n[\\/]/, /\.test\./], i18nImport: (f) => rel(f, 'superadmin-portal/src/i18n') },
  mobile: { root: 'mobile/src', src: 'mobile/src', out: 'mobile/src/i18n/en.generated.json', prefix: 'm', skip: [/[\\/]i18n[\\/]/, /\.test\./], i18nImport: (f) => rel(f, 'mobile/src/i18n') },
};
const ROOT = path.resolve(import.meta.dirname, '..');
function rel(file: string, target: string) { let r = path.relative(path.dirname(file), path.join(ROOT, target)).replace(/\\/g, '/'); if (!r.startsWith('.')) r = './' + r; return r; }

const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const app = APPS[arg('--app') ?? ''];
if (!app) { console.error('--app admin|portal|mobile'); process.exit(1); }
const DRY = process.argv.includes('--dry');

const ATTRS = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label', 'hint', 'tip', 'sub', 'confirmLabel', 'emptyText', 'description', 'headerName', 'accessibilityLabel', 'accessibilityHint']);
const PROPS = new Set(['label', 'title', 'headerName', 'placeholder', 'hint', 'tip', 'sub', 'description', 'confirmLabel', 'text', 'badge']);
const CALLS = new Set(['setError', 'setNotice', 'setMsg', 'setBusy', 'setInfo', 'setErr', 'setSaved', 'setDone', 'notify', 'alert']);
const SKIP_TAGS = new Set(['code', 'pre', 'style', 'script', 'kbd']);
const ENT: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&rsquo;': '’', '&lsquo;': '‘', '&quot;': '"', '&#39;': "'", '&mdash;': '—', '&ndash;': '–', '&hellip;': '…', '&middot;': '·', '&times;': '×', '&rarr;': '→', '&larr;': '←', '&copy;': '©', '&bull;': '•' };

const hasLetters = (s: string) => /\p{L}/u.test(s);
/** Does this literal read as text a person sees (not a code, a class list, a path, a unit)? */
function looksLikeText(s: string): boolean {
  const v = s.trim();
  if (!v || !hasLetters(v)) return false;
  if (/^(https?:|\/|\.|#|[a-z]+:\/\/)/.test(v) || /^[A-Z0-9_]+$/.test(v) || /^[a-z0-9_.:\-/]+$/.test(v)) return false;     // url, path, ENUM, token
  if (/^[a-z][A-Za-z0-9]*$/.test(v)) return false;                                                                   // camelCase identifier
  if (/\b(px|rem|em|vh|vw|flex|grid|bg-|text-|border-|rounded|w-\d|h-\d|p[xytblr]?-\d|m[xytblr]?-\d)\b/.test(v) && !/\s[A-Z]/.test(v)) return false;     // looks like classes
  return v.length >= 2;
}
const decode = (s: string) => s.replace(/&#?\w+;/g, (m) => ENT[m] ?? m);
const hasUnknownEntity = (s: string) => /&#?\w+;/.test(s.replace(/&#?\w+;/g, (m) => (ENT[m] ? '' : m)));

function cleanJsx(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  let last = -1;
  lines.forEach((l, i) => { if (/[^ \t]/.test(l)) last = i; });
  let out = '';
  lines.forEach((l0, i) => {
    let line = l0.replace(/\t/g, ' ');
    if (i !== 0) line = line.replace(/^[ ]+/, '');
    if (i !== lines.length - 1) line = line.replace(/[ ]+$/, '');
    if (line) { if (i !== last) line += ' '; out += line; }
  });
  return out;
}

const slug = (s: string) => {
  const words = s.replace(/\{\w+\}/g, ' ').normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 5);
  const w = words.map((x, i) => (i === 0 ? x.toLowerCase() : x[0].toUpperCase() + x.slice(1).toLowerCase())).join('');
  return (w || 'text').replace(/[^A-Za-z0-9]/g, '').slice(0, 40) || 'text';
};

interface Edit { start: number; end: number; text: string }
const catalogue: Record<string, string> = {};
const stats = { jsxText: 0, attrs: 0, literals: 0, moduleLevel: 0, skippedComplex: 0, files: 0 };
const moduleLevel: string[] = [];

function files(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') files(p, out); } else if (/\.tsx$/.test(e.name) && !app.skip.some((r) => r.test(p))) out.push(p);
  }
  return out;
}

for (const file of files(path.join(ROOT, app.src))) {
  const text = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const stem = path.basename(file, '.tsx').replace(/[^A-Za-z0-9]/g, '');
  const taken = new Map<string, string>();        // text -> key (this file)
  const keys = new Set<string>();
  const edits: Edit[] = [];
  const used = new Set<string>();
  sf.forEachChild(function find(n) { if (ts.isIdentifier(n)) used.add(n.text); n.forEachChild(find); });
  const imported = /import\s*\{[^}]*\bt as (tr|tx|txt)\b/.exec(text)?.[1];          // a file keeps the name it was given the first time
  const alias = imported ?? ['tr', 'tx', 'txt'].find((a) => !used.has(a)) ?? 'tr';

  const keyFor = (value: string): string => {
    const have = taken.get(value);
    if (have) return have;
    let k = `${app.prefix}.${stem}.${slug(value)}`;
    let n = 2;
    while (keys.has(k) && catalogue[k] !== value) k = `${app.prefix}.${stem}.${slug(value)}${n++}`;
    keys.add(k); taken.set(value, k); catalogue[k] = value;
    return k;
  };
  const call = (value: string, vars?: string[]) => `${alias}(${JSON.stringify(keyFor(value))}${vars && vars.length ? `, { ${vars.join(', ')} }` : ''})`;
  const inFunction = (n: ts.Node) => { for (let p = n.parent; p; p = p.parent) if (ts.isFunctionLike(p) || ts.isClassLike(p)) return true; return false; };
  const alreadyTranslated = (n: ts.Node) => ts.isCallExpression(n.parent) && /^(tr|tx|txt|t|tOr)$/.test(n.parent.expression.getText(sf));

  // a simple {value}: a name, or a chain of names (a.b.c); returns its placeholder name and source
  const simple = (e: ts.Expression): { name: string; src: string } | null => {
    if (ts.isIdentifier(e)) return { name: e.text, src: e.text };
    if (ts.isPropertyAccessExpression(e) && !e.questionDotToken) { const base = simple(e.expression); if (base) return { name: e.name.text, src: e.getText(sf) }; }
    if (ts.isNonNullExpression(e) && ts.isIdentifier(e.expression)) return { name: e.expression.text, src: e.expression.text };
    return null;
  };

  const literalText = (e: ts.Node): string | null => (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? e.text : null);

  /** A literal (or the literal branches of a condition) inside an expression that is drawn on screen. */
  const literalsIn = (e: ts.Node, out: ts.Node[]) => {
    if (ts.isParenthesizedExpression(e)) return literalsIn(e.expression, out);
    if (ts.isConditionalExpression(e)) { literalsIn(e.whenTrue, out); literalsIn(e.whenFalse, out); return; }
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) { literalsIn(e.right, out); if (e.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) literalsIn(e.left, out); return; }
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isTemplateExpression(e)) out.push(e);
  };
  const translateLiteral = (e: ts.Node) => {
    if (alreadyTranslated(e)) return;
    if (ts.isTemplateExpression(e)) {
      // `Saved ${n} rows` -> tr('...', { n })  when every ${} is simple
      let tpl = e.head.text; const vars: string[] = []; const names = new Set<string>();
      for (const sp of e.templateSpans) {
        const s = simple(sp.expression);
        if (!s) { stats.skippedComplex++; return; }
        let nm = s.name; let i = 2; while (names.has(nm)) nm = s.name + i++;
        names.add(nm); vars.push(nm === s.src ? nm : `${nm}: ${s.src}`); tpl += `{${nm}}` + sp.literal.text;
      }
      if (!looksLikeText(tpl.replace(/\{\w+\}/g, ''))) return;
      edits.push({ start: e.getStart(sf), end: e.end, text: call(tpl, vars) }); stats.literals++;
      return;
    }
    const v = literalText(e);
    if (v === null || !looksLikeText(v)) return;
    if (!inFunction(e)) { stats.moduleLevel++; moduleLevel.push(`${path.relative(ROOT, file)}: ${v}`); return; }
    edits.push({ start: e.getStart(sf), end: e.end, text: call(v) }); stats.literals++;
  };

  function visit(n: ts.Node) {
    // ---- text between tags
    if ((ts.isJsxElement(n) || ts.isJsxFragment(n)) && !(ts.isJsxElement(n) && SKIP_TAGS.has(n.openingElement.tagName.getText(sf)))) {
      const kids = n.children;
      let run: ts.Node[] = [];
      const flush = () => {
        if (run.length) {
          let tpl = ''; const vars: string[] = []; const names = new Set<string>();
          let ok = true, anyText = false;
          for (const k of run) {
            if (ts.isJsxText(k)) { const raw = k.text; if (hasUnknownEntity(raw)) { ok = false; break; } const c = decode(cleanJsx(raw)); if (c && hasLetters(c)) anyText = true; tpl += c; }
            else { const ex = (k as ts.JsxExpression).expression!; const lit = literalText(ex); if (lit !== null) { tpl += lit; if (hasLetters(lit)) anyText = true; } else { const s = simple(ex); if (!s) { ok = false; break; } let nm = s.name; let i = 2; while (names.has(nm)) nm = s.name + i++; names.add(nm); vars.push(nm === s.src ? nm : `${nm}: ${s.src}`); tpl += `{${nm}}`; } }
          }
          const body = tpl.trim();
          if (ok && anyText && looksLikeText(body.replace(/\{\w+\}/g, '')) && !/[{}]/.test(body.replace(/\{\w+\}/g, ''))) {
            const lead = /^\s/.test(tpl) ? "{' '}" : '', trail = /\s$/.test(tpl) && tpl.trim() ? "{' '}" : '';
            edits.push({ start: run[0].pos, end: run[run.length - 1].end, text: `${lead}{${call(body, vars)}}${trail}` }); stats.jsxText++;
          } else if (!ok && run.some((k) => ts.isJsxText(k) && hasLetters(cleanJsx(k.text)))) stats.skippedComplex++;
        }
        run = [];
      };
      for (const k of kids) {
        if (ts.isJsxText(k)) { run.push(k); continue; }
        if (ts.isJsxExpression(k) && k.expression && (simple(k.expression) || literalText(k.expression) !== null) && !k.dotDotDotToken) { run.push(k); continue; }
        flush();
      }
      flush();
    }
    // ---- attributes people read
    if (ts.isJsxAttribute(n) && n.initializer && ATTRS.has(n.name.getText(sf))) {
      const init = n.initializer;
      if (ts.isStringLiteral(init) && looksLikeText(init.text) && !init.text.includes('&')) { edits.push({ start: init.getStart(sf), end: init.end, text: `{${call(init.text)}}` }); stats.attrs++; }
      else if (ts.isJsxExpression(init) && init.expression) { const found: ts.Node[] = []; literalsIn(init.expression, found); found.forEach(translateLiteral); }
    }
    // ---- literals inside expressions that are drawn: {busy ? 'Saving…' : 'Save'}
    if (ts.isJsxExpression(n) && n.expression && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) {
      if (!(simple(n.expression) || literalText(n.expression) !== null)) { const found: ts.Node[] = []; literalsIn(n.expression, found); found.forEach(translateLiteral); }
    }
    // ---- { label: 'Foo' } and setError('...') inside functions
    if (ts.isPropertyAssignment(n) && PROPS.has(n.name.getText(sf).replace(/['"]/g, '')) && inFunction(n)) translateLiteral(n.initializer);
    if (ts.isPropertyAssignment(n) && PROPS.has(n.name.getText(sf).replace(/['"]/g, '')) && !inFunction(n) && literalText(n.initializer) !== null && looksLikeText(literalText(n.initializer)!)) { stats.moduleLevel++; moduleLevel.push(`${path.relative(ROOT, file)}: ${literalText(n.initializer)}`); }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && CALLS.has(n.expression.text)) n.arguments.forEach((a) => { const found: ts.Node[] = []; literalsIn(a, found); found.forEach(translateLiteral); });
    // ---- [['light', 'Light'], ['dark', 'Dark']]: the words after the first element of each pair inside a list, inside a function
    if (ts.isArrayLiteralExpression(n) && ts.isArrayLiteralExpression(n.parent) && inFunction(n)) n.elements.slice(1).forEach((el) => { if (literalText(el) !== null || ts.isTemplateExpression(el)) translateLiteral(el); });
    n.forEachChild(visit);
  }
  visit(sf);
  if (!edits.length) continue;

  // overlapping edits (a literal inside a text run) are not both applied: keep the outer one
  edits.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Edit[] = [];
  for (const e of edits) if (!kept.length || e.start >= kept[kept.length - 1].end) kept.push(e);
  let out = text;
  for (const e of [...kept].reverse()) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  const importLine = `import { t as ${alias} } from '${app.i18nImport(file)}';`;
  if (!new RegExp(`import\\s*\\{[^}]*\\bt as ${alias}\\b`).test(out)) {
    const m = /^(?:import[^;]*;\s*\n)+/m.exec(out);
    const eol = out.includes('\r\n') ? '\r\n' : '\n';
    out = m ? out.slice(0, m.index + m[0].length) + importLine + eol + out.slice(m.index + m[0].length) : importLine + eol + out;
  }
  stats.files++;
  if (!DRY) fs.writeFileSync(file, out);
}

const outFile = path.join(ROOT, app.out);
let existing: Record<string, string> = {};
try { existing = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { /* first run */ }
const merged = { ...existing, ...catalogue };
if (!DRY) { fs.mkdirSync(path.dirname(outFile), { recursive: true }); fs.writeFileSync(outFile, JSON.stringify(merged, null, 1) + '\n'); fs.writeFileSync(path.join(path.dirname(outFile), `module-level-${arg('--app')}.txt`), moduleLevel.join('\n') + '\n'); }
console.log(JSON.stringify({ app: arg('--app'), dry: DRY, ...stats, newKeys: Object.keys(catalogue).length, totalKeys: Object.keys(merged).length }, null, 1));
