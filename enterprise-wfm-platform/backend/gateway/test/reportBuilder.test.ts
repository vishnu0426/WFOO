import test from 'node:test';
import assert from 'node:assert/strict';
import { compileReport, DATASETS, shapeRows, SpecError, toCsv } from '../src/modules/reportBuilder.ts';

test('a plain list: chosen columns, an organisation filter, a default order and a limit', () => {
  const r = compileReport({ dataset: 'employees', columns: ['employee_number', 'name', 'team'] });
  assert.match(r.sql, /^SELECT e\.employee_number AS c1, e\.first_name \|\| ' ' \|\| e\.last_name AS c2, tm\.name AS c3 FROM employees e/);
  assert.match(r.sql, /WHERE e\.tenant_id = :t ORDER BY e\.employee_number LIMIT 1001$/);
  assert.deepEqual(r.params, []); assert.equal(r.limit, 1000);
});

test('values are always bound, never pasted into the SQL', () => {
  const evil = "x'; DROP TABLE employees; --";
  const r = compileReport({ dataset: 'employees', filters: [{ col: 'name', op: 'contains', value: evil }, { col: 'status', op: '=', value: evil }, { col: 'hire_date', op: 'between', value: ['2020-01-01', '2021-01-01'] }] });
  assert.ok(!r.sql.includes('DROP'), r.sql);
  assert.equal(r.params.length, 4);
  assert.ok(r.params.includes(evil));
});

test('a column, comparison or dataset name the caller invents is refused', () => {
  assert.throws(() => compileReport({ dataset: 'employees; drop', columns: [] }), SpecError);
  assert.throws(() => compileReport({ dataset: 'employees', columns: ['name; select 1'] }), /is not a column/);
  assert.throws(() => compileReport({ dataset: 'employees', filters: [{ col: 'status', op: 'like' as any, value: 'x' }] }), /not a comparison/);
  assert.throws(() => compileReport({ dataset: 'employees', filters: [{ col: 'e.status = 1 OR 1=1 --', op: '=', value: 1 }] }), SpecError);
  assert.throws(() => compileReport({ dataset: 'employees', measures: [{ fn: 'drop' as any }] }), /not a total/);
  assert.throws(() => compileReport({ dataset: 'employees', columns: ['name'], sort: [{ col: 'hire_date' }] }), /Sort by one of the columns shown/);
});

test('types are checked: a number column wants a number, a date wants a date, sum needs numbers', () => {
  assert.throws(() => compileReport({ dataset: 'employees', filters: [{ col: 'weekly_contract_hours', op: '>', value: 'lots' }] }), /not a number/);
  assert.throws(() => compileReport({ dataset: 'shifts', filters: [{ col: 'day', op: '=', value: '26/11/2026' }] }), /dates look like/);
  assert.throws(() => compileReport({ dataset: 'employees', measures: [{ fn: 'sum', col: 'team' }] }), /needs a number column/);
});

test('totals by group: group columns first, then the totals, ordered by the groups', () => {
  const r = compileReport({ dataset: 'shifts', groupBy: ['team'], measures: [{ fn: 'sum', col: 'hours', as: 'Hours worked' }, { fn: 'count' }], filters: [{ col: 'schedule_status', op: '=', value: 'PUBLISHED' }] });
  assert.match(r.sql, /SELECT tm\.name AS c1, sum\(s\.length_slots \/ 4\.0\) AS c2, count\(\*\) AS c3 FROM schedule_shifts s/);
  assert.match(r.sql, /GROUP BY tm\.name ORDER BY 1 LIMIT/);
  assert.deepEqual(r.columns.map((c) => c.label), ['Team', 'Hours worked', 'Rows']);
  assert.deepEqual(r.params, ['PUBLISHED']);
});

test('the limit is kept within bounds', () => {
  assert.equal(compileReport({ dataset: 'history', limit: 10_000_000 }).limit, 10_000);
  assert.equal(compileReport({ dataset: 'history', limit: -5 }).limit, 1);
});

test('every dataset compiles with all of its own columns and is filtered by the organisation', () => {
  for (const d of DATASETS) {
    const r = compileReport({ dataset: d.id });
    assert.ok(r.sql.includes(`${d.tenant} = :t`), d.id);
    assert.equal(r.columns.length, d.cols.length);
    assert.equal(new Set(d.cols.map((x) => x.id)).size, d.cols.length, `${d.id} has duplicate column ids`);
  }
});

test('rows are shaped to column ids, truncation is reported, CSV neutralises spreadsheet formulas', () => {
  const cols = [{ id: 'name', label: 'Name', type: 'text' as const }, { id: 'n', label: 'Count', type: 'number' as const }];
  const s = shapeRows([{ c1: 'a', c2: 1 }, { c1: '=cmd()', c2: 2 }, { c1: 'extra', c2: 3 }], cols, 2);
  assert.equal(s.truncated, true); assert.equal(s.rows.length, 2);
  const csv = toCsv(s.rows, cols);
  assert.ok(csv.includes("'=cmd()")); assert.ok(csv.startsWith('﻿Name,Count'));
});
