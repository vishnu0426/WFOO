/**
 * Lists the fixed messages the gateway sends back when it refuses something (bad('...'), conflict('...'), new HttpError(status, 'CODE', '...')), so each app can show them in the
 * person's language. The apps look a message up by its own English wording (tx() in each app's i18n); a message with a value in it ("Employee 41 not found") is not a fixed text and
 * stays English. Writes backend/gateway/i18n/server-messages.txt, which scripts/i18n-build.ts adds to the catalogue as x.<message>.
 *
 *   npx tsx scripts/i18n-server.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'backend/gateway/src');
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : /\.ts$/.test(e.name) && !/\.test\./.test(e.name) ? [path.join(d, e.name)] : []);

const ONE_ARG = new Set(['bad', 'conflict', 'forbidden']);
const found = new Map<string, string>();
const text = (n: ts.Node | undefined): string | null => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null);
const readable = (s: string) => /\p{L}/u.test(s) && s.trim().length >= 4 && /\s/.test(s.trim());

for (const file of walk(SRC)) {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const callee = n.expression.getText(sf);
      const args = n.arguments ?? [];
      let msg: string | null = null;
      if (ts.isCallExpression(n) && ONE_ARG.has(callee)) msg = text(args[0]);
      else if (ts.isNewExpression(n) && callee === 'HttpError') msg = text(args[2]);
      if (msg && readable(msg)) found.set(msg, path.relative(ROOT, file).split(path.sep).join('/'));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
// the fixed texts the error handler itself writes (http.ts)
for (const m of ['One of the values is not valid (check dates and numbers).', 'The request body is not valid JSON.', 'That already exists (a unique value is duplicated).',
  'That is outside the sites and regions you have access to.', 'That is referenced by other records and cannot be changed this way.', 'Internal error']) found.set(m, 'backend/gateway/src/http.ts');

const lines = [...found.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([m, f]) => `${f}: ${m.replace(/\r?\n/g, ' ')}`);
fs.writeFileSync(path.join(ROOT, 'backend/gateway/i18n/server-messages.txt'), lines.join('\n') + '\n');
console.log(`${lines.length} fixed server messages`);
