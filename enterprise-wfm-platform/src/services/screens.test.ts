/** backend/gateway/node_modules/.bin/tsx --test src/services/screens.test.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canSee, SCREEN_NEEDS } from './screens.ts';
import { parseCsv } from '../components/reports/csv.ts';

/** The left menu, read from the file itself so a new item cannot be added without saying who may see it. */
function menu(): { id: string; subs: string[] }[] {
  const src = readFileSync(new URL('../components/layout/NavigationSidebar.tsx', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('export const NAV_ITEMS'), src.indexOf('\n];'));
  return block.split(/\r?\n {2}\{\r?\n/).slice(1).map((item) => {
    const ids = [...item.matchAll(/id: '([a-z-]+)'/g)].map((m) => m[1]);
    return { id: ids[0], subs: ids.slice(1) };
  });
}

describe('menu and permissions', () => {
  it('every menu item has an entry saying who may see it', () => {
    const items = menu();
    assert.ok(items.length >= 8 && items.some((i) => i.id === 'reports'));
    for (const i of items) for (const key of i.subs.length ? i.subs.map((s) => `${i.id}/${s}`) : [i.id]) assert.ok(SCREEN_NEEDS[key] !== undefined, `${key} has no entry in screens.ts`);
  });
  it('report screens follow the report permissions', () => {
    const only = (...have: string[]) => (p: string) => have.includes(p);
    assert.equal(canSee('reports', 'report-library', only('report:read')), true);
    assert.equal(canSee('reports', 'report-builder', only('report:read')), false);
    assert.equal(canSee('reports', 'report-data', only('report:read', 'report:bi')), true);
    assert.equal(canSee('audit', undefined, only('report:read')), false);
  });
});

describe('the results file reader', () => {
  it('reads quoted cells, doubled quotes and skips empty lines', () => {
    assert.deepEqual(parseCsv('﻿queue,date\r\n"Sales, EU",2026-11-30\r\n\r\n"say ""hi""",x'), [['queue', 'date'], ['Sales, EU', '2026-11-30'], ['say "hi"', 'x']]);
  });
});
